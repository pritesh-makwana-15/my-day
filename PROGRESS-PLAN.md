# My Day: how it works

Status: Progress tree, sync line and Import are **built and published** (app version v1.0.0).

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

Other features: add and edit tasks (date range, time range, priority, repeat, subtasks), the "+" button, Select mode, Undo, Trash, light and dark mode, backup and restore, reset, works offline, installs on the phone, Google sign-in and Sheet sync.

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

## 3. The Progress page

- **All tasks** summary, then **By project** as a tree: Project → Task → Subtask. Tap to open. All closed at the start. Then **Habits**.
- Task %: ticked task = 100%. Otherwise ticked subtasks ÷ all subtasks. No subtasks = 0%.
- Project %: the average of its tasks. "done / total" counts ticked tasks.
- **Repeating task:** counted once, using its latest day up to today (or the first coming day if none has arrived).
- Unfinished tasks come first. Tasks without a project are under **No project**. Rest tasks and archived projects are left out.
- Subjects and units are in **Exams → Subjects**. The Today exam card still shows **units**.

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

## 8. Still to do

- Remove the built-in starter data (subjects, units, exams, routine, sample tasks) and clear it from the app and Sheet. **Waiting for your "yes".**
- Android APK: after 6 January.
