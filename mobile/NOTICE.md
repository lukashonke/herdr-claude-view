# Third-party notices

## Code adapted from T3 Code (MIT)

These Expo config plugins were copied from the mobile app in T3 Code
(https://github.com/pingdotgg/t3code, `apps/mobile`) and adapted. Each file says so at the top:

- `plugins/withAndroidGradleHeap.cjs`: raises the Gradle and Kotlin daemon heap.
- `plugins/withAndroidWindowDisplayMetrics.cjs`: makes window metrics follow the real window on
  foldables and in split screen.
- `plugins/withAndroidTabletOrientation.cjs`: allows every orientation on large screens.

The same app was a design reference for the client layer, the wide layout and the chat feed
(list settings that keep the reader's place when a row opens or older pages load, and folding a
finished turn's work behind one line), but no other code was copied. Its names, logos and icons are not used anywhere in this app.

```
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Geist and Geist Mono (SIL Open Font License 1.1)

`assets/fonts/*.ttf` are Geist and Geist Mono by The Geist Project Authors
(https://github.com/vercel/geist-font). The full license is in `assets/fonts/OFL.txt`.

`assets/fonts/GeistMono-*.ttf` are modified: `scripts/build-mono-fonts.py` adds the symbols
terminal programs draw (⏺ ⎿ ✻ ⏵ ⏸ ✓ ✗ ❯ ⚠ and a few more) to the originals in
`assets/fonts/source/`. Most of those glyphs come from DejaVu Sans Mono 2.37
(https://dejavu-fonts.github.io), under the Bitstream Vera license with DejaVu's changes in the
public domain; its full text is in `assets/fonts/source/DejaVu-LICENSE.txt`.

## Icons

lucide (https://lucide.dev) under the ISC license, installed from npm as `lucide-react-native`.

## Markdown and code colors

marked (https://marked.js.org) under the MIT license and highlight.js (https://highlightjs.org)
under the BSD 3-Clause license, both installed from npm.
