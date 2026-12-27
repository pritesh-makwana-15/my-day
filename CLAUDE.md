# Rules for My Day

## After every finished change

1. Test it, then commit with a clear message.
2. Create an **annotated** Git tag with the next version. Check existing tags first (`git tag -l`, and `git ls-remote --tags origin`).
   - First tag: `v1.0.0`. New feature: next minor (`v1.1.0`). Fix: next patch (`v1.1.1`).
   - Never move or delete an old tag.
3. Push the commit and the tag. Never force push.
4. Never commit backups, the user's task JSON files, secrets or signing keys.
5. Add one line to `CHANGELOG.md`: version, date, changes.
6. Tell the user the tag name and commit ID.

## Also

- Keep `PROGRESS-PLAN.md` up to date after any change.
- Never delete or reset the user's data without a clear "yes".
- Bump `VERSION` in `sw.js` when app files change.
- Answer the user in short, simple English.
