# Spacetime · Visual audit and implementation plan

15 December 2026 · Local redesign preview at `c3964b7` · Proposal only

**Start with the transition from Week to a task.** In Week, four Library items read like four lines of a notebook. Open Library and those same items acquire boxes, drag handles, a filter column and a different typeface. On a 390 × 844 phone viewport the first row starts around 280 px down. The most useful test of the redesign is whether opening a task feels like getting a closer look at it.

## What to carry forward

Keep the Day and Week grids as the reference. Preserve the generous date heading, quiet rules, warm background, off-white scheduled blocks, dark current block and orange time marker. Preserve click-to-type, dragging, resizing and keyboard entry.

- Use Week’s sans serif for words. Reserve monospace for compact times, durations and codes. Start with 15–16 px task names and 13–14 px secondary text. Get separation from spacing before lowering contrast.
- In the default theme, use orange for today or now, graphite for selection and red for genuine warnings or destructive actions. Retain user-selected colors and priority cues. Give every state a second cue such as a check, shape, label or line.
- Let a task keep its identity across views. Show the same short title and format durations consistently as 15m, 1h or 1h 30m. Wrap in lists and details. Avoid ellipses, clipped words and tiny type. For a block too small for the full title, use a readable, reversible display label with the complete wording available on open. Never rewrite saved text to fit a layout.

## 1 · Capture and Library

| Surface | What breaks continuity | Proposed change |
| --- | --- | --- |
| Timeline editor | A bright white card, heavy background blur, bold title, monospaced notes and a blue plus interrupt the grid. An empty tag appears in red. | Keep the schedule recognizable behind a warm sheet. Lead with title and notes. Use a neutral “Add tag” and a labeled “Add subtask”. Keep Done in place and separate Delete from routine actions. |
| Quick Add and Library editing | Quick Add has a separate boxed header. Library and scheduled tasks use different editor styles. | Share type, field spacing, focus treatment and action placement. Keep quick entry to one field initially. Show the destination, time and any active constraints. Preserve existing save behavior. |
| Full Library | Task titles lose the sidebar’s visual hierarchy. Mobile shows two rows of filter chips, inline capture and a floating add button. | Extend the sidebar’s rows. Align durations right. Keep one obvious add action per layout. Put inactive filters behind Filter, show applied filters and a way to clear them. Keep Details and the ten-day toggle easy to reach. Retain the desktop tag column as a collapsible option. |

**Preview first** — Compare Week, the open editor and full Library side by side. Type “send an email to Dave about the new video project” directly on the timeline. If shortened to “Email Dave”, the original should be visible in details alongside existing notes. Repeat with shortening disabled or unavailable, a manual rename and two similar tasks. Check that no information disappears and that scheduling from Library still works.

## 2 · Make switching views predictable

| Surface | Observation | Proposed change |
| --- | --- | --- |
| Month | The white square grid, blue selection and boxed Today controls differ from Week. At 1277 × 718 the selected agenda falls below the fold. On mobile, “Write [60] FLEX” requires decoding. | Put the selected date and agenda in the desktop left column. Put the calendar on the right with fine rules. Use an orange dot for today and a thin outline for selection. Stack the agenda below on phones. Show “3 pm · Write · 1h” and reveal flexibility in details. |
| Week List | Oversized uppercase weekdays dominate small tasks. Completed rows repeat a dot, DONE and a strike. | Use “Wed 9” with Week’s today dot. Align time, title and duration. Use one clear completion mark. Keep date navigation and jumping to today. |
| Day List | A blue time rail, duration bars, gap markers and a second blue add button compete with two tasks. | Reuse the Week List row. Keep the useful note preview and gap insertion. Give now the orange marker. Remove duplicate add controls wherever an equivalent entry point remains. |
| Mobile navigation and More | Small uppercase labels, raised selected tab, blue counts and red Sign out pull attention away from the schedule. | Keep destinations and gestures in place. Use readable sentence case, a single active indicator, neutral counts and a checked Routines state. Group view controls above destinations and account actions. |
| Focus | The dial, task and Next row already work. The blue tick, FLEX label and equal-weight outlined buttons compete with the timer. | Keep the dial and hold-to-complete gesture. Use the orange tick, plain time range and quieter secondary actions. Make the remaining time unambiguous at both hour and minute scales. |
| Sequencer | “Rough cut” repeats the same film icon across twelve quarter-hour cells. | Keep every cell interactive. Test one label per continuous task with faint subdivisions, a visible current cell and an accessible name for each slot. Keep the existing grid if grouping impairs editing. |

**Preview check** — Follow “Rough cut” through grid, list, Month, Sequencer and Focus. The date, current task and next action should stay easy to find. Test a selected date other than today and a dense day with overlapping events.

## 3 · Organize the secondary pages

- **Insights** opens as “Analytics” with seven period buttons, a second metric selector and four totals. Use “Insights” throughout. Start with one period selector, “6h completed of 19h scheduled” and the existing time-by-tag bars. Keep custom ranges, filters, goals, trends and reflection available below. Distinguish hours from task completion rate.
- **Settings** gives Help and Feedback the first two wide rows and splits automatic location and timezone into separate boxes. Lead with schedule and appearance, combine related timezone controls, place title shortening with task preferences and group support near the end. Keep Advanced, recovery and account controls discoverable.
- **Limbo and Archive** use different containers and faint empty-state text. Keep the quick side drawer for Limbo and the larger history view for Archive. Share Library rows and readable headings. Replace Limbo’s two explanations with “Unfinished tasks appear here after their scheduled time.” Hide Expand when Archive is empty. Preserve move, complete, restore and delete distinctions.
- **Shared dialogs** for tags, calendars, groups, reflection, daily completion, Help and feedback should reuse the editor’s heading, close control and action spacing. Keep confirmation, sync failure and recovery messages prominent.

## 4 · Finish before release

Review sign-in, verification, reset, onboarding, billing, web and iOS paywalls, landing, legal pages and error states against the finished app. Update product imagery last. Keep prices, renewal terms, restore purchases and support links legible. Treat Universe separately until its place in navigation is decided. Preserve its visualization.

## Implementation and review

1. Extend the existing variables in `src/schedule.css` to reusable text, row, date-control and sheet styles. Check menus rendered outside `.app-workspace`. The selected color scheme also sets the global accent. Avoid changing that globally to fix a single menu.
2. Start in `TaskEditPanel`, `taskEditor.css`, `QuickAddBar`, `LibraryEditModal` and `LibraryPanel`. Then share the date controls and task rows across `CalendarView`, `WeekListView`, `DayListView` and `AppNav`. Review each pass in sample mode on the redesign branch.
3. Compare desktop and phone screenshots with empty, busy and long-title examples. Include dark mode, Comfortable mode, custom priorities, keyboard focus, touch targets, reduced motion and the on-screen keyboard. Check that closing a sheet restores focus and scroll position. Run interaction tests before one consolidated release review.

**Evidence and limits** — Visually reviewed the desktop sample’s Day and Week grids and lists, Month, Focus, Sequencer, More, scheduled editor, Library, Insights, Settings and empty Limbo and Archive. Also reviewed Week, Library, Month and Focus at phone width. Remaining dialogs, populated recovery flows and public or account pages are source-based follow-ups. The phone check used a browser viewport. Native devices, real accounts and billing flows still need verification. Sample-only model status and reset controls are excluded from the product audit.

## Design standard · the notebook page

Established 15 December 2026 on the Library editor (`LibraryEditModal`) and adopted for every sheet, dialog and detail view that follows. Styles live in `src/schedule.css` under `.paper-sheet`.

**Principle: an empty task should look almost empty.** Complexity accumulates as the user adds information. Typography carries the hierarchy; boxes, pills and dividers are the exception.

| Element | Treatment |
| --- | --- |
| Destination (“Library”) | 14 px, muted, top left. One word when the context is implied. |
| Done | Top right, 15 px, regular weight, muted until hover. |
| Title | First, 28 px (24 px on phones), regular weight, ink. |
| Metadata | One unboxed row of icon + text at 14 px: duration, due, tag, then attachment and •••. Unset values in muted gray; set values in ink; overdue in red. Each control opens its panel in place of the body (see below). |
| Overflow ••• | Everything used occasionally: icon, urgency, importance, and Delete last, in red, below a separator. Set options reappear in the metadata row. |
| Details | 17 px body text, placeholder “Add details”. |
| Subtasks | 17 px, thin 1 px graphite boxes at 42% ink centred on the first line, compact rows. “+ Add subtask” as a quiet inline action. |
| Sheet | Warm white (`--paper-sheet`), 7 px radius, a barely-there shadow, 560 px wide, growing with content. No footer, no divider. |

**Rules**

- Sentence case everywhere: interface labels, menus, buttons and generated task titles (“Pick up groceries”, not “Pickup Groceries”). Proper names keep their capitals. Never rewrite what the user typed.
- Interactive text is never fainter than `--paper-dim`. Calm comes from fewer elements, not lower contrast.
- Text fields show focus with the caret only; buttons and menu items keep a visible ring for keyboard focus.
- Minimum sizes: 17 px body, 14 px secondary, 13 px only for dense numeric labels set in monospace.
- Graphite for selection, orange only for now, red only for warnings and destructive actions.

### One surface, one decision at a time

Each control in the metadata row opens its panel in place of the sheet's body while the title and metadata stay anchored (`src/components/SheetPanels.tsx`). Panels use large, unboxed, left-aligned type; choosing returns to the task; Escape or the same control returns without a change; a 180 ms fade joins the states.

| Control | Panel |
| --- | --- |
| Duration | Presets (15m–4h) and a custom number of minutes |
| Due | Today, Tomorrow, Next week, In a month, and a minimal calendar |
| Tag | Two-column list; typing filters every level; subtags open with a back arrow; New tag and No tag at the end |
| Attachment | Existing files and Choose a file |
| ••• | Icon, urgency, importance, then Delete in red |
