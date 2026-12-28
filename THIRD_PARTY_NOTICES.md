# Third-party notices

This game is under the [MIT license](LICENSE). Some of what it is built on belongs to others.

## In this repository

The project was started from the Immersive Web SDK (IWSDK) starter project by Meta Platforms, Inc. and affiliates. `AGENTS.md`, `src/AGENTS.md`, `public/scenes/AGENTS.md`, `public/ui/AGENTS.md`, `vite.config.ts` and other set-up files come from it, some with changes. They are under this license:

```
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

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

The models, rivers, sounds and menus are made in code in this repository. There are no downloaded models, pictures, sounds or fonts in it.

## In the published game

`npm run build` puts packages from npm into the game: mainly IWSDK, three.js, pmndrs/uikit and the Inter font (SIL Open Font License 1.1). Their notices are written to `third-party-licenses.md` beside the built page, and are published with it.

`@drawcall/uikitml` 0.1.8, which IWSDK pins, states no license in its package; its authors publish it under MIT from 0.1.10.

## Only used for development

These are installed from npm and are not in the repository or the game. `@meta-quest/metavr`, a headset command-line tool, is under the Meta Platform Technologies SDK License rather than an open-source one, so installing it means accepting Meta's terms. `sharp` uses `libvips`, which is under the LGPL.
