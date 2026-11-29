#!/bin/sh
# Git holds the reference locks during prepared. Keep the user's original
# configuration for its hook and any Git commands that hook starts.
if [ "$GITX_DELETE_CONFIG_SET" = x ]; then
    GIT_CONFIG_PARAMETERS=$GITX_DELETE_CONFIG
    export GIT_CONFIG_PARAMETERS
else
    unset GIT_CONFIG_PARAMETERS
fi

input=$GITX_DELETE_GUARD/input
cat > "$input" || exit 1

check_source() {
    while read -r old new ref; do
        [ "$ref" = "$GITX_DELETE_REF" ] || continue
        case "$new" in *[!0]*|'') continue ;; esac
        current=$(git rev-parse --verify "$ref" 2>/dev/null)
        if [ "$current" = "$GITX_DELETE_SHA" ]; then
            : > "$GITX_DELETE_GUARD/validated" || return 1
        elif [ -z "$current" ] && [ -f "$GITX_DELETE_GUARD/committed" ]; then
            # The files backend can delete a packed ref in an earlier part of
            # this same branch command, then prepare its loose-ref cleanup.
            :
        else
            printf '%s\n' "branch '$ref' changed while preparing deletion; refresh and retry" >&2
            return 1
        fi
    done < "$input"
}

if [ "$1" = prepared ]; then
    check_source || exit 1
elif [ "$1" = committed ] && [ -f "$GITX_DELETE_GUARD/validated" ]; then
    : > "$GITX_DELETE_GUARD/committed" || exit 1
fi

if [ -x "$GITX_DELETE_ORIGINAL_HOOK" ]; then
    "$GITX_DELETE_ORIGINAL_HOOK" "$@" < "$input"
    result=$?
    [ "$result" = 0 ] || exit "$result"
fi

if [ "$1" = prepared ]; then
    # User hooks can run other commands; validate again before releasing them.
    check_source || exit 1
fi
exit 0
