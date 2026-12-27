# My Day: how it works

Status: **v2.3.0**, a general to-do app. No project is special.

## 1. Screens

| Screen | What it has |
|---|---|
| Today | Greeting, All / To Do / WIP / Done filter, Work in Progress, backup reminder, Countdown, today's tasks with quick add, habits, pending from earlier, pinned notes |
| Calendar | Month view with project dots (red dot = countdown), legend filter, tasks of the chosen day, reorder, Someday list |
| Task details | Project, date, time, slot, priority, status, repeat, tab, item, countdown, icon (optional), notes, subtasks |
| Projects | Cards, new, archived; 41 icons in groups with search |
| Project | Tasks tab plus your own tabs; edit, archive, target date |
| Progress | Report with period filter and charts; per project: Project → Tab → Task → Subtask |
| More | Habits, Notes, Settings and backup, Trash |

## 2. Data (IndexedDB `myPlanner`, data version 3)

| List | Main fields |
|---|---|
| projects | id, name, icon, color, target, archived, tabs |
| tasks | id, title, projectId, tabId, parentId (item), date, endDate, from, to, slot, priority, repeat, note, subtasks, done, wip, countdown, icon |
| habits, memos, trash | as before |

A new user starts empty. An "item" is a task in a tab. Old saved-data names are kept.

## 3. Upgrade from older data (v2.0.0)

Done once, on open, restore, import or sync. Subject → item, unit → subtask, exam → task with countdown, routine → one item "Exam day routine", study/revision task → normal task linked to its item. Ids come from the old ids, so devices never make copies. The app checks that nothing is missing, and keeps a `before-general` copy on the device.

## 4. Google Sheet sync

- Saved on the device first; only changed items are sent; newest change wins per item; deletes only mark rows.
- An empty browser downloads first and uploads nothing.
- 7-day login. Only Gmails in `ALLOWED_EMAILS` (top of Apps Script) may sync. The list in GitHub is empty on purpose.
- Old `subjects`, `exams`, `routine` rows are converted and marked deleted.

## 5. Import tasks

Settings → Import tasks. Preview first; only adds. See `sample-import.json`: projects → tabs → items → subtasks, and tasks (title, project, tab, item, date, endDate, from, to, priority, repeat, note, subtasks, countdown, done). Old files (items, units, exams, routine) still work.

## 6. Known limits

- Two devices editing the same task: the newest wins, the other edit is lost.
- Trash does not sync.
- A device on an old app version can drop newer fields. Update all devices.
- The Sheet keeps deleted rows, so it slows as it grows.
- Not tested on a real phone by the developer.

## 7. Still to do

- Android APK: after 6 January.
