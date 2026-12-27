# My Day: how it works

Status: Progress tree, sync line and Import are **built and published** (app version v1.10.0).

## 1. Screens and features

| Screen | What it has |
|---|---|
| Today | Greeting, sync line, All / To Do / WIP / Done filter, Work in Progress, backup reminder, exam card (units studied and next exam), today's tasks with quick add, habits, pending tasks, pinned notes |
| Calendar | Month view with dots, tasks of the chosen day, reorder, Someday (no date) list |
| Task details | Project, date, time, slot, priority, status, repeat, notes, subtasks; WIP, Done, Edit, Delete |
| Projects | Project cards, new project, archived projects |
| Project | Edit, archive, target date, add task, open and done tasks |
| Exams project | Three tabs: Timetable, Exams & routine, Subjects (add, rename and delete subjects and units) |
| Progress | See part 3 |
| More | Habits, Notes, Settings and backup, Trash |

Other features: add and edit tasks (date range, time range, priority, repeat, subtasks), the "+" button, Select mode, Undo, Trash, light and dark mode, backup and restore, delete all data, works offline, installs on the phone, Google sign-in and Sheet sync.

## 2. How data is stored

Everything is one saved object in the browser (IndexedDB database `myPlanner`). It has separate lists:

| List | Main fields |
|---|---|
| projects | id, name, icon, colour, target date, archived; the Exams project has `kind: exam` |
| tasks | id, **projectId**, title, date, endDate, from, to, slot, done, wip, priority, repeat, note, type, **subjectId**, **unitIds**, **subtasks** |
| subtasks | stored inside their task: id, text, done |
| subjects | id, name, **units** |
| units | stored inside their subject: id, name |
| others | exams, routine, habits, memos (notes), trash, settings (name, title, theme) |

How they are linked:

- **Project → Task:** the task holds the project's id. A task can have no project.
- **Task → Subtask:** the subtasks are inside the task.
- **Exam task → Subject → Unit:** the task holds a subject id and unit ids.
- Subjects are not linked to a project by id. They belong to the Exams project by rule.
- A subtask has only a name and a tick. It has no date and no WIP.

## 3. The Progress page (report)

- Filter: Today, 7 days, 30 days, All.
- Cards: Total, Done, WIP, Pending. Donut: Done, WIP, To Do. Bars: tasks finished per day (All shows the last 30 days).
- Project bars: ticked tasks / all tasks. Tap to open the project.
- Plain-word report: done count, overdue tasks, best day. Habit streaks stay.
- A period includes tasks planned on those days or finished on them. "All" counts a repeating task once.
- Completion dates are recorded from v1.1.0. Older finished tasks have none and are not in the bar chart.

## 4. Google Sheet sync

How it works:

1. Every change is saved on the device first.
2. You sign in with Google. The script checks that login on every request.
3. Only changed items are sent, to the `items` tab. One row per item.
4. For the same item, the newest change wins. A delete only marks the row.
5. An empty browser downloads first and uploads nothing.
6. It syncs after a change, when the app opens, when internet returns, every minute, and with "Sync now".

Your phone screenshot shows "Synced", so it works with your real account.

Known problems and limits:

- The login lasts about 1 hour. You may need to sign in again.
- Trash stays on each device.
- "Newest wins" is for the whole item. If two devices edit the same task, one edit is lost.
- The script reads the whole tab on each sync, so it gets slower as rows grow.
- A device still running an old app version can drop the new date and time fields if you edit there.
- Only the test users you added in Google can sign in.
- In the Sheet, data is in the **items** tab, not Sheet1.
- Not tested on a real phone by the developer.

## 5. Import tasks

**More → Settings and backup → Import tasks.** You see a preview first. It only adds; tasks already there are skipped. Sample: `sample-import.json`.

A task needs only a `title`. Optional: `project`, `date`, `endDate` (YYYY-MM-DD), `from`, `to` (24-hour, like 18:00), `priority` (low, medium, high), `slot`, `note`, `subtasks`.

## 6. Sync line

"Synced" shows for 3 seconds after opening or returning, then hides. "Sync failed", "Sign in again" and "Waiting to sync" stay. The last sync time is in Settings.

## 7. Reload and updates

Swiping down does not reload. A new version shows "Update available" with an Update button. Reload keeps your screen.

## 8. Empty start and Delete all data

A new browser starts empty, with only an empty Exams project. **Settings → Delete all data** clears this device and marks every row deleted in the Sheet. Login, settings and column names stay. To get data back: restore a backup, then **Sync now → Combine**.

## 9. Project items (v1.3.0)

Every project has its own items with optional sub-items. They are stored like subjects, with a projectId, so the Sheet and script did not change. Tap a project in Progress for its report. Import accepts items, exam dates and routine.

## 10. 7-day login (v1.4.0)

Google sign-in once; the script then issues a random session for 7 days and keeps only its hash in Script Properties. Every request checks it. Deploy: paste apps-script/Code.gs, then Manage deployments → Edit → New version.

## 11. Custom tabs (v1.5.0)

Every project can have its own tabs after "Tasks" (Exams keeps its three first). Each tab has its own items and sub-items that can be ticked. Deleting a tab moves it and its items to Trash and keeps tasks. No Sheet or script change.

## 12. Sync button and spacing (v1.6.0)

A round Sync button sits under "+" on main screens: spins, then shows a tick only when the Sheet saved everything. Spacing is 12px between cards and 8px under titles.

## 13. Colours (v1.7.0)

All colours come from CSS variables at the top of index.html. Light mode is warm cream, dark mode deep blue-grey. Project colours are unchanged.

## 14. One task form, tab items as tasks (v1.8.0)

Tab items are ordinary tasks with a tabId. Older items are converted when the app opens (a copy is kept in IndexedDB as "before-tabs"). Exam subjects and units are unchanged. No Apps Script change.

## 15. Project colours (v1.9.0)

Task cards show a dot and project name in the project colour (grey dot if none). The calendar has one dot per project and a legend; tap a name to filter.

## 16. Priority borders (v1.10.0)

Priority is picked with four buttons. Each task card has a border in its priority colour (Low blue, Medium orange, High red).

## 17. Still to do

- Android APK: after 6 January.
