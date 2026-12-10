# Copycat
Copycat labels fenced code blocks and blockquotes in Pi's interactive transcript. Run `/cp <n>` to copy block `#n`, or run `/cp` to open the picker.

For paste-ready Markdown with inner backtick fences, use a `~~~md` outer fence or an outer backtick fence longer than any inner fence. If a completed top-level `md` or `markdown` block uses triple backticks for both, Copycat can recover the draft by lengthening its outer fences for display and copying. It stops at a different fence or a blank line after a possible closing fence. Adjacent untagged blocks with no blank line after the first closing fence can still look like one draft. Copycat does not change stored messages.
