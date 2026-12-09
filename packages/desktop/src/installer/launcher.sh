#!/bin/bash
# The executable of Unbound Installer.app. It asks what to do through AppleScript dialogs, then runs the
# injector bundled beside it, which quits Discord, changes it and opens it again.
set -uo pipefail

title='Unbound Installer'
contents="$(cd "$(dirname "$0")/.." && pwd)"

case "$(uname -m)" in
	arm64) injector="$contents/MacOS/unbound-desktop-arm64" ;;
	*) injector="$contents/MacOS/unbound-desktop-x64" ;;
esac

# The injector names this app, not the terminal, when macOS needs App Management permission.
export UNBOUND_HOST_APP="$title"

# Runs AppleScript with the text as arguments, so nothing in it needs escaping.
applescript() {
	local script="$1"
	shift
	osascript - "$@" <<<"$script"
}

show_message() {
	applescript 'on run argv
	activate
	display dialog (item 2 of argv) with title (item 1 of argv) buttons {"OK"} default button "OK" with icon note
end run' "$title" "$1" >/dev/null
}

show_error() {
	applescript 'on run argv
	activate
	display dialog (item 2 of argv) with title (item 1 of argv) buttons {"OK"} default button "OK" with icon caution
end run' "$title" "$1" >/dev/null
}

# Prints the picked item, or nothing when the person cancels.
choose() {
	local prompt="$1"
	shift
	applescript 'on run argv
	activate
	set choices to items 3 thru -1 of argv
	set picked to choose from list choices with title (item 1 of argv) with prompt (item 2 of argv) default items {item 1 of choices}
	if picked is false then return ""
	return item 1 of picked
end run' "$title" "$prompt" "$@"
}

describe_state() {
	case "$1" in
		injected) echo 'Unbound installed' ;;
		clean) echo 'not installed' ;;
		stale) echo 'needs repair after a Discord update' ;;
		broken) echo 'broken: reinstall Discord' ;;
		foreign) echo 'patched by another mod (Vencord, Equicord...): uninstall that first' ;;
		*) echo "$1" ;;
	esac
}

if [[ ! -x "$injector" ]]; then
	show_error 'This copy of Unbound Installer is missing its injector. Download it again from the releases page.'
	exit 1
fi

status="$("$injector" status 2>&1)"

if [[ "$status" == 'No Discord install found.'* ]]; then
	details="${status#No Discord install found.}"
	details="${details#$'\n'}"

	if [[ -z "$details" ]]; then
		details='Install Discord, open it once so it finishes setting up, then run Unbound Installer again.'
	fi

	show_error "Unbound Installer could not find Discord."$'\n\n'"$details"
	exit 1
fi

# Status lines are "<channel> <state> <path>"; indented lines are details.
channels=()
summary=''

while read -r channel state _; do
	[[ "$channel" =~ ^(stable|ptb|canary|development)$ ]] || continue
	channels+=("$channel")
	summary+="Discord $channel: $(describe_state "$state")"$'\n'
done < <(grep -v '^ ' <<<"$status")

if (( ${#channels[@]} == 0 )); then
	show_error "Unbound Installer could not read your Discord installs:"$'\n\n'"$status"
	exit 1
fi

action="$(choose "${summary}"$'\n''What do you want to do?' 'Install or update Unbound' 'Repair after a Discord update' 'Uninstall Unbound')"

case "$action" in
	'Install or update Unbound') command=inject ;;
	'Repair after a Discord update') command=repair ;;
	'Uninstall Unbound') command=uninject ;;
	*) exit 0 ;;
esac

channel="${channels[0]}"

if (( ${#channels[@]} > 1 )); then
	picked="$(choose 'Which Discord?' "${channels[@]}" 'All of them')"

	case "$picked" in
		'') exit 0 ;;
		'All of them') channel=all ;;
		*) channel="$picked" ;;
	esac
fi

output="$("$injector" "$command" --channel "$channel" --dist "$contents/Resources/dist" 2>&1)"
code=$?

if (( code != 0 )); then
	show_error "$output"
	exit "$code"
fi

if [[ "$command" == uninject ]]; then
	show_message "Unbound is removed and Discord is back to normal."$'\n\n'"$output"
else
	show_message "Unbound is installed. In Discord, press Cmd+Shift+U to open its settings."$'\n\n'"$output"
fi
