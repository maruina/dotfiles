function unshort --description 'Resolve a URL through its redirects and copy the final destination'
    set -l url
    if test (count $argv) -ge 1
        set url $argv[1]
    else
        set url (string trim (pbpaste))
    end

    if test -z "$url"
        echo 'unshort: no URL given and the clipboard is empty' >&2
        return 1
    end

    if not string match -rq '^https?://' -- $url
        set url "https://$url"
    end

    for hop in (seq 1 10)
        set -l matches (string match -r '^https?://([^/:?]+)' -- $url)
        if test (count $matches) -lt 2
            echo "unshort: cannot parse the host from $url" >&2
            return 1
        end
        set -l host $matches[2]

        set -l errf (mktemp)
        set -l result (curl -sS --max-redirs 0 --max-time 30 --max-filesize 1M \
            -o /dev/null -w '%{http_code}\t%{redirect_url}' $url 2>$errf)
        set -l curl_status $status

        # A local resolver or firewall can block tracking domains, either at
        # lookup (curl exit 6) or by answering with a sinkhole address so the
        # connection fails (curl exit 7). Fall back to Cloudflare DoH and pin
        # the address with --resolve.
        # deliberate: pins only port 443 because tracked links are https.
        if test $curl_status -eq 6; or test $curl_status -eq 7
            set -l ip (curl -sS --max-time 10 \
                'https://cloudflare-dns.com/dns-query?name='$host'&type=A' \
                -H 'accept: application/dns-json' \
                | jq -r '[.Answer[]? | select(.type == 1) | .data] | .[0] // empty')
            if test -z "$ip"
                echo "unshort: cannot reach $host locally and the DoH lookup failed" >&2
                cat $errf >&2
                rm -f $errf
                return 1
            end
            echo "  $host is DNS-blocked; pinned to $ip with DoH" >&2
            set result (curl -sS --max-redirs 0 --max-time 30 --max-filesize 1M \
                -o /dev/null --resolve $host':443:'$ip \
                -w '%{http_code}\t%{redirect_url}' $url 2>$errf)
            set curl_status $status
        end

        set -l parts (string split \t -- $result)
        set -l code $parts[1]
        set -l next $parts[2]

        if test -n "$code"; and test "$code" -ge 300; and test "$code" -lt 400; and test -n "$next"
            if not string match -rq '^https?://' -- $next
                set next (python3 -c 'import sys, urllib.parse; print(urllib.parse.urljoin(sys.argv[1], sys.argv[2]))' $url $next)
            end
            echo "[$hop] $code $url"
            rm -f $errf
            set url $next
            continue
        end

        if test -z "$code"; or test "$code" = 000
            echo "unshort: request failed for $url" >&2
            cat $errf >&2
            rm -f $errf
            return 1
        end

        rm -f $errf
        echo "$url"
        printf %s $url | pbcopy
        echo 'Copied to the clipboard.'
        return 0
    end

    echo "unshort: more than 10 redirects; stopped at $url" >&2
    return 1
end
