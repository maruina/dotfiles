function maruina --description 'Branch name helpers for the maruina/<ticket-or-feature> convention'
    if test (count $argv) -lt 1
        _maruina_usage >&2
        return 2
    end
    switch $argv[1]
        case branch-name
            if test (count $argv) -lt 2
                _maruina_usage >&2
                return 2
            end
            set -l slug (_maruina_slug $argv[2..-1])
            if test -z "$slug"
                echo 'maruina branch-name: description contains no name characters' >&2
                return 2
            end
            echo "maruina/$slug"
        case jira-ticket
            if test (count $argv) -lt 2; or not string match -qr '^[A-Za-z][A-Za-z0-9]+-[0-9]+$' -- $argv[2]
                echo 'maruina jira-ticket: expected a ticket key like PROJECT-123' >&2
                _maruina_usage >&2
                return 2
            end
            set -l key (string upper -- $argv[2])
            set -l slug (_maruina_slug $argv[3..-1])
            if test -z "$slug"
                echo "maruina/$key"
            else
                echo "maruina/$key-$slug"
            end
        case -h --help help
            _maruina_usage
        case '*'
            echo "maruina: unknown subcommand: $argv[1]" >&2
            _maruina_usage >&2
            return 2
    end
end

function _maruina_slug
    set -l text (string join ' ' -- $argv)
    # Lowercase, turn every non [a-z0-9] run into one dash, trim dashes, cap
    # the slug length for a short branch ref, then trim again after the cap.
    string replace -ra '[^a-z0-9]+' '-' -- (string lower -- $text) \
        | string replace -ra '^[-]+|[-]+$' '' \
        | string sub --length 63 \
        | string replace -ra '[-]+$' ''
end

function _maruina_usage
    echo 'usage: maruina branch-name <description...>'
    echo '       maruina jira-ticket <PROJECT-123> [description...]'
end
