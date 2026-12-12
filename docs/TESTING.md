# Manual test checklist

The automated tests (`npm test`) cover the pure modules: the maths, parsing, fitting, data
and state code, and, since Phase 13c (D80), the logic that used to live inside the views:
the analysis panel's fields (`expr/panel.js`), the fit card (`fit/card.js`), the graph's
gestures (`plot/gestures.js`), the digitiser's marker editing (`data/digitise-edit.js`) and
the grid (`plot/grid.js`). What stays in the DOM (layout, focus, touch handling, canvas
drawing, the service worker) has no automated tests, because the project has no
dependencies (D9) and so no browser test runner. It is checked by hand, or by a headless
Chrome script that is kept out of the repository, against this list.

Run the list for anything a change touches, on a phone (portrait, about 390 px wide) and on
a desktop browser, in both themes. Note what was checked and how under the phase's
decision in `docs/DESIGN.md`. *Not checked yet* marks checks still to do.

## Everyday use

- **Graph rows:** typing `y = x^2 - 3x` draws it; the analysis button opens the panel with
  dy/dx = 2x − 3; at x = 2 it shows y = −2 · gradient 1 · tangent y = x − 4; ∫ from 0 to 2
  is −3.333333333; the points of interest list Root 0, y-int (0, 0), Min (1.5, −2.25) and
  Root 3, and tapping one marks it on the graph. A field that doesn't evaluate (`2 +`) shows
  its error in red. A polar row (`r = 2`) shows the area ½∫r² dθ = 12.56637061 with the
  domain as placeholders, and a note when the range is more than a turn.
- **Gestures on the graph:** two fingers pinch about their midpoint (the point under them
  stays under them); lifting one finger carries on as a pan; one finger pans; a double tap
  zooms in 2× about the tap; the mouse wheel and a trackpad pinch zoom about the pointer;
  a tap on empty space clears the trace and the selection; dragging a point with a handle
  moves its sliders, and a tap on it shows its coordinates.
- **Data and fits:** paste `x,y` data, import it, add a fit: the card shows the equation
  rounded to its errors, the parameter table with ± SE and 95% intervals, n, R², adj. R²,
  RMSE and s; Details shows the model, method, degrees of freedom and the correlation table
  (upper triangle empty, |r| > 0.95 marked). Copy results pastes into a spreadsheet as
  tab-separated rows, with decimal commas for a data set that uses them.
- **Digitiser:** open a photo; in Calibrate, taps place x₁, x₂, y₁, y₂ in turn (tapping
  a placed marker while the active one still needs placing places it there, so x₁ and y₁
  can share the origin); Undo and Redo step through the placements; type the values, Next;
  taps add points; a point can be dragged (with the magnifier), nudged with the arrow keys
  (Shift for ten pixels), deleted with Delete or Backspace, and Ctrl+Z brings it back.
  On touch, press and hold aims with the magnifier before placing.

## Checks run, by phase

### Phase 10 feedback (D74), in headless Chrome

- *Notes keep their height* after Graph → Data, Calc or Solve → Graph, for each example; after opening an example from Help while on the Data tab, or undoing on another tab, then going to Graph; straight away after turning the phone or resizing the window; and while typing. No “ResizeObserver loop” error appears in the console.
- *Deleting a folder:* × on a folder with rows asks, with the right counts (“3 rows and 1 note”; “it” for one row). Cancel, Escape and a tap outside the card each leave everything as it was. Keep them moves the rows out of the folder; Delete them too removes the folder and its rows; each is one undo step. An empty folder goes without asking. Tab and Shift+Tab stay on the three buttons, which stack below 460 px wide and are at least 44 px tall, in both themes. Not checked yet: Backspace in an empty folder name deletes just the folder and keeps its rows, and a shared link arriving while the card is open cancels it and shows its own card.

### Phase 12a (D76), in headless Chrome

- y = Σ(1/kˣ, k, 1, 10⁴) isn't drawn, and its row says “Not drawn: …”; zooming with it on screen stays quick (about 0.1 s a redraw); changing it to a light sum draws it and the warning goes. A second row with its analysis panel open isn't affected by the first (no warning: curves that weren't drawn are left out of intersections). A row's count shows from 1,800 (“1,800 / 2,000”) and typing stops at 2,000. At 450 rows a note appears under the add bar; at 500 the add buttons are disabled and the note says why, and Enter adds nothing and shows a toast. Saved work over the limits opens cut, with a toast listing what was cut. A shared link over the limits: the dialog says what opening it cuts, and so does the toast after Open. Calc: nested sums give “Too much work: …”, and the Calc line has its own count, as do Solve's equation and a custom fit model (“459 / 500”). The on-screen keypad adds nothing to a row at 2,000 characters. No console errors. Not checked yet: dragging a point whose coordinates need a large Σ.

### Phase 12b (D77), in headless Chrome

- With a 100,000-point data set (4.5 million characters saved), a change is saved and one warning says storage is nearly full, naming the data set, with “Save project file”; further changes don't repeat it. With storage filled by another key, a change gives the lasting “Your latest changes aren’t saved …” warning, which stays through further changes; its “Save project file” downloads the project; once there is room again, the next change is saved and the warning goes. With storage refused (setItem throws a SecurityError), the first change gives “Your work isn’t being saved …”; closed, it stays closed through the next change. Long toasts use the width, with their buttons underneath; short ones keep their buttons beside them. No console errors. Not checked yet: the two-minute return of a closed warning, and a real Safari, which may allow less than 5 MB.

### Phase 13c (D80), in headless Chrome after moving the views' logic

- *Analysis panel:* the everyday checks above for `y = x^2 - 3x` and `r = 2`, including
  the red error for `2 +` and the points of interest; the range in the panel's heading
  changes with zooming.
- *Gestures:* a wheel zoom (−6…6 became −3.8…3.8), a two-finger pinch out (−6…6 became
  −3…3), a one-finger pan, and a double tap (zoom 2×), each followed in the panel's
  heading. No console errors.
- *Fit card:* a line through six pasted points: the equation y = 1.04 + 2.003x, the
  table, statistics and Details as above.
- *Digitiser:* calibration taps in turn (x₁ and y₁ sharing a spot), undo and redo, values
  typed, three points added, one dragged and nudged with the arrow keys, deleted, and
  brought back with Ctrl+Z. No console errors.
- *Not checked yet:* a real phone (touch and the magnifier's hold to aim), and Safari.

### Phase 15a (D82), in headless Chrome at 390 px wide

- *Solve → Polynomial:* `(x - 1)(x - 2)…(x - 12)` gives x = 1 … 12, each to 12 figures,
  with no ≈. `(x - 0.1)^4 (x + 2)` gives x = −2 and x = 0.1 (×4), with “or 4 roots within
  ± 0.000022” under it, and the note explains. `(x+2.875)^6 (x+1.875)^6 (x+1)^6` gives
  three roots marked ≈ (×6), each with its ± and spread. Long detail lines wrap inside
  the cards. No console errors.
- *Not checked yet:* a real phone.

### Phase 15b (D83), in headless Chrome at 390 px wide

- *Analysis panel, ∫ from … to …:* `y = e^(-x)` from 0 to 10^6 gives ∫ = 1 (± 3.1×10⁻¹¹);
  `y = abs(x - 0.3)^(-0.9)` from −1 to 1 gives 19.91544726 with no warning;
  `y = x - abs(x)` from 0 to 5 gives 0 with the “0 at every point sampled” warning, which
  wraps inside the panel; `y = tan(x)` from 0 to 3 says it doesn't converge near
  x = 1.5708. No console errors.
- *Not checked yet:* a real phone; the Calc tab and Riemann sums, which use the same
  integrator (their Node tests pass).


### Phase 14 (D84), in headless Chrome against main

Phase 14 changes the structure, not the behaviour, so each PR is compared with main in
headless Chrome (Playwright, kept out of the repository): the same scenarios run on both
builds, and their screenshots are compared pixel by pixel and their text (the panel,
toasts, settings) and saved state exactly, with the build stamp left out. The scenarios,
at 390 × 844 unless marked: every example (also at 1280 × 800); the analysis panel for
`y = x^2 - 3x` and `r = 2`, an error, a slider and a table; each kind of row (1280 × 800);
polar in degrees with a domain error; log axes; notes and folders; data with line,
polynomial, exponential and custom fits, bands and residuals (also at 1280 × 800), a box
plot and a histogram; Solve (two equations, two polynomials, a linear and a non-linear
system); typing a row and opening its analysis; adding rows, a note and a folder, then
undo; wheel zoom, a pan, a double click and a tap; a tap on a curve and on a point of
interest; Calc with five entries; Settings; editing a data cell; zoom to fit on six kinds
of graph; dragging a point; secant, Taylor and derivative together; a θ sweep; placing a
solution curve; the exported PNG (byte for byte); “Add sliders”; Taylor's coefficient
table and Add to graph; a list's Show all; deleting a folder (the card, then Keep them);
" making a note; setting a slider; moving between rows and moving a row from the keyboard;
rows with errors, a loop and a Σ over its budget; digitising a photo by axes (calibrated,
three points, a drag, nudges and an undo, then added); known length with wheel zoom and
Escape twice; pasting data with a decimal comma, a bad cell and σy; editing the table;
switching, renaming and deleting data sets; and a histogram with its bin width, column and
statistics. Screenshots taken part-way through (dialogs, the digitiser's steps) are
compared too. A difference of a few pixels at an
icon's edge (anti-aliasing that varies between runs of one build) is tolerated.

- *14a (D85):* all 42 scenarios then in the list match main.
- *14b, graph view (D86):* all 54 match main.
- *14b, expression list (D87):* all 62 match main; the ▷ of a slider, a secant and a cobweb
  play and pause as before.
- *14b, data panel and digitiser (D88):* all 68 match main, and the 7 screenshots taken
  part-way through; touch placing in the digitiser and the magnifier's hold to aim behave
  as before.
- *14c, the worker (D89):* all 68 match main (Solve answers and fits now arrive from the
  worker a moment after the page draws, and end up the same). Also checked: typing a
  6-unknown system with no solution (`x^2+y^2+z^2+u^2+v^2+w^2 = -1` and five more) causes
  no long tasks; changing the model of a 7-parameter custom fit of 3,000 points shows
  “Working…”, fades the card and the curve, and ends with the same card as main; the page
  opened from `file://` starts its worker.
- *14c, clean-ups (D90):* all 81 match main, with the 9 screenshots taken part-way through.
  13 scenarios are new, for the shared-link dialog moved onto `ui/confirm.js`: the dialog
  at 390 × 844 and 1280 × 800, with and without the over-size line, also in dark mode;
  Open; Open over the limits; Cancel; Escape; a tap on the backdrop; the keyboard (Cancel
  first, Tab and Shift+Tab between the two buttons, focus taken back from elsewhere, Enter
  on Open); a second link while the dialog is open; a link while a folder's delete question
  is open; and a damaged link. The dialog's text, its label and where the focus is are
  compared too; only its description changed (it now includes the last line).

To check by hand after Phase 14c: in Solve's System mode, type a system with no
solution and six unknowns: the keypad keeps up, the previous answers fade with
“Working…”, then the new answer appears. In the Data tab, change a custom model of a
large data set: the card fades with “Working…” and the curve fades on the graph, then
both update.
Open a shared link (Share, Copy link, then paste it into a new tab): “Open a shared
project?” looks and works as before; Cancel, Escape and a tap outside it leave your work
alone, and Open replaces it with an Undo.

### Phase 16 (D91), in headless Chrome against main

Phase 16 changes how busy rows are drawn, not what is drawn, so it is compared with main
the same way as Phase 14, with one allowance: an implicit curve, an inequality's region or a
family is now painted by the drawing worker and placed on the graph as an image, which can
differ from painting it on the graph by a rounding step at antialiased edges. Screenshots
taken once drawing has settled may therefore differ by at most 4/255 in a colour channel
(the most is where a family's curves cross); anything more is a difference. The panel's
text and the saved state must match exactly, and the exported PNG byte for byte (it is
painted on the page). Long tasks are timed as in D90: 6 keys typed at 6 a second into the
row, a 150 px mouse drag over a second and 6 wheel steps, with the CPU slowed 4× through
`Emulation.setCPUThrottlingRate`, at 390 × 844 and 1280 × 800.

- *16a, the drawing worker (D92):* all 56 scenarios match main within that allowance, with
  identical text, saved state and PNG. They are: implicit curves, regions (one, two and
  general comparisons, dashed and solid edges) and families (lines, stems, polar,
  parametric, Σ) at 390 × 844 and 1280 × 800, also in dark mode; log axes; degrees;
  definitions (a function of x and y, a variable); a sequence's starting value used by a
  family; data-set columns; lists counted from 0; rows over their Σ/Π budget (the warning
  under the row); a hidden busy row; typing into a busy row and into an unrelated row;
  changing a definition two busy rows use; a busy row turned into y = …, and cleared;
  undo; a pan and a wheel zoom at both sizes; a double click; dragging a point whose slider
  two busy rows use, at both sizes; tracing an implicit curve and a family member; hiding
  and showing a busy row; zoom to fit; a resize; the exported PNG at both sizes; and every
  example at both sizes. With `Worker` removed the page matches main pixel for pixel; from
  `file://` the drawing worker starts and the pictures appear. With the worker's answers
  held back for 0.9 s, typing into a busy row fades its picture and shows “Working…” under
  it, and the other rows stay as they are.
- *16b, timings (D93):* the measure above, on main (two runs) and after Phase 16 (three
  runs), for `sin(x^2 + y^2) = sin(xy) + 0.1`, `sin(xy) = cos(x + y) + 0.1`,
  `sin(xy) > cos(x + y) + 0.1` and `y = sum(sin(k x)/k, k, 1, [1...50]) + 0.1`, typing
  `234567` at the end. At 390 × 844 typing, panning and zooming give no long tasks (main:
  2–16 per action, up to 342 ms). At 1280 × 800 there is at most an odd one of 52–71 ms
  (main: 6–18, up to 447 ms). `y = sin(x) + 0.1` and `x^2 + y^2 = 9.1` are timed as a
  reference: none on either, apart from the circle's odd 60–70 ms task on main.
- *Not checked yet:* a real phone (the timings above are headless Chrome with the CPU
  slowed 4×).

To check by hand after Phase 16, on a phone: type into `sin(x^2 + y^2) = sin(xy)`,
`sin(xy) > cos(x + y)` and `y = sum(sin(k x)/k, k, 1, [1...50])`: the keypad keeps up
and each picture catches up a moment later; on a slow phone it fades with “Working…”
under its row until it does, and the other rows stay as they are. Pan and pinch: the
pictures move and stretch with your fingers (edges brought into view are blank for a
moment) and sharpen once you let go. Drag a point whose slider a busy row uses: the row
follows a moment behind. Tap an implicit curve and a family's curve: the trace works as
before. Save image: the PNG looks as before.
