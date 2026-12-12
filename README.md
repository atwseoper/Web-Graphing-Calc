# Web Graphing Calculator

A modern 2D graphing calculator that ships as **one self-contained HTML file**. It works offline, with no dependencies, and is designed for portrait phones first, then landscape tablets and desktops.

**Live:** https://atwseoper.github.io/Web-Graphing-Calc/

Status: version 2.0. Phases 0–4 (graphing, analysis and solving, data and curve fitting, polish and extras) are complete, Phase 5 makes the installed app work offline and has shared links ask before they open, Phase 6 adds draggable points, Riemann sums, Taylor polynomials and secant → tangent, Phase 7 adds log axes and statistics, Phase 8 reads data points off a photo of a graph, Phase 9 adds lists, curve families and sequences, and Phase 10 adds notes, folders and a gallery of examples. Phases 11–14 come from a code review: Phase 11 fixed answers that could be wrong without a warning, Phase 12 keeps the page responsive with huge or hostile input and says when work can't be saved, and Phase 13 broadened the tests (answers checked against independent ones over random cases, 35 NIST regression problems, and the views' logic moved into tested modules). Phase 15 fixed what Phase 13's tests found: repeated polynomial roots are recognised and every root says how far rounding can move it, and integrals find very narrow features and singularities away from 0, or say when they can't be sure. Phase 14 split the largest modules into smaller tested ones and moved curve fitting and solving into a background worker, so typing doesn’t wait for them; Phase 16 does the same for drawing busy implicit curves, inequalities and curve families, which are worked out and painted in a second background worker while the previous picture follows your fingers. See [docs/DESIGN.md](docs/DESIGN.md) for the full design, feature list and roadmap.

## Features

- Multiple y = f(x), x = g(y), parametric and polar graphs with pan, pinch-zoom and trace; animated θ/t sweep; linear or log axes (semi-log and log-log)
- Implicit curves (x² + y² = 9), shaded inequalities (y < x², 0 < y < x), slope fields with solution curves (y′ = x − y)
- Expressions shown as written maths (fractions, powers, roots, Σ) under each row
- Variables, functions and sliders (with a play button and step); piecewise conditions `{x < 0: -x, x}`; `f'(x)`; Σ and Π
- Lists and ranges (`[1, 2, 3]`, `[1...10]`), indexing `L[2]`, list functions (mean, median, stdev …); a list in a row draws a family of curves, and `(L, M)` draws points; data set columns as lists (`D_1.x`)
- Recursive sequences (`u(n) = 2u(n − 1) + 1`, `u(0) = 1`) drawn as points, with cobweb diagrams for first-order recurrences
- Graph analysis: tap a curve to see its roots, extrema, intercepts and intersections; derivative, tangent, integrals with error estimates, polar area
- Statistics: summary statistics of each column (mean, median, both standard deviations, quartiles by the TI-84 method or interpolated, IQR, correlation r), histograms and box plots; normal, t, χ², binomial and Poisson distribution functions (pdf, cdf, inverse), with probabilities shaded on the graph and discrete distributions drawn as stems
- Equation solver: single equations, solve-for-any-variable, polynomials (complex roots), linear systems and non-linear systems
- Data: open CSV files or paste spreadsheet cells, with automatic detection of separators, decimal commas (1,5) and headers; several data sets; an editable table; σy error bars
- Photo digitiser: read data points off a photo or screenshot of a graph, calibrated by its axes (linear or log, even tilted), a known length, or four known points for photos taken at an angle; a magnifier for aiming; the photo itself is never stored
- Curve fitting: line, polynomial, exponential, power, logarithmic, logistic, sinusoidal, Gaussian and custom models; exact QR for models linear in their parameters, Levenberg–Marquardt for the rest; standard errors, 95% intervals, R², χ² for weighted fits, confidence and prediction bands, residual plots; export of data and results. Validated against the NIST StRD certified values.
- Notes and folders to organise and explain your rows, with drag-to-reorder; a gallery of ten built-in examples in Help
- Undo and redo; share a whole project (graphs, data and fits) as a link, with nothing uploaded (opening one asks first); save and open project files; save the graph as a PNG with a key; install it on your phone's home screen or as a Windows app, where it starts with no connection and offers new versions with a “New version · Reload” message
- Safe with huge or hostile input: a row holds up to 2,000 characters, a project 500 rows, and Σ/Π work is budgeted, so nothing can freeze the page; a project or link over the limits opens with what was cut listed. Work is saved in the browser as you go, with a warning (and “Save project file”) when storage is nearly full or a save fails

## Development

Requires Node.js 20 or later. There are no npm dependencies.

```sh
npm run dev       # serve src/ unbundled at http://localhost:5173
npm test          # run unit tests (Node's built-in test runner)
npm run build     # produce dist/graphcalc.html (single self-contained file) and dist/sw.js
npm run preview   # build, then serve dist/
```

Every push to `main` runs the tests, builds the file and deploys it to GitHub Pages (see `.github/workflows/pages.yml`).

### Source layout

```
src/            index.html shell, styles/, js/ (ES modules), examples/ (built-in example projects, inlined by the build)
tests/          unit tests for pure (DOM-free) modules; tests/nist/ holds the NIST StRD data
build/          zero-dependency bundler, build script and dev server
docs/           design document (DESIGN.md) and the manual test checklist (TESTING.md)
```

`src/sw.js` is the one file outside the single page: a tiny service worker (not bundled) that the Pages site serves beside the page so the installed app starts offline. The build stamps it with the build info and a hash of the page. `graphcalc.html` works the same without it, and skips it when opened from disk or from the dev server.

The build uses a small in-house bundler (`build/bundle.mjs`) that supports only a restricted subset of ES module syntax. The rules are listed at the top of that file.

## Licence

[PolyForm Noncommercial License 1.0.0](LICENSE.md). It is free for personal, hobby, educational and other non-commercial use. Commercial use is not permitted without separate permission from the author.

Required Notice: Copyright (c) 2026 atwseoper (https://github.com/atwseoper)
