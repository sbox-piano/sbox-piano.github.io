#!/bin/bash
# Whether a built converter still has what main.js uses: its page, its file box and three of its buttons
set -e
test -s "$1/index.html"
test -s "$1/build/bundle.js"
grep -q 'build/bundle.js' "$1/index.html"
for words in 'Download Image' 'Copy Text' 'writeText' '.download' '.mid,.midi,.json'; do
	grep -qF -- "$words" "$1/build/bundle.js" || { echo "The converter has no \"$words\" any more"; exit 1; }
done
echo "The converter has everything"
