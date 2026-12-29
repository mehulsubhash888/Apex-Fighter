# Apex-Fighter
Coordinate conventions: right-handed, Y-up, meters, fixed-dt simulation. Follow `.agents/rules/*.md` and keep all 13 non-negotiables intact.

## GitHub update workflow

After each completed task, inspect the diff, run relevant checks, commit and push the completed task to the existing remote, then report the commit and results. Do not force-push or include unrelated user files. If checks fail or a safe push is blocked, do not push; report the reason.

- After completing each prompt that changes the game, commit the changes and push them to the configured GitHub remote and current branch without asking for another confirmation. Use a clear, concise commit message.
- Do not make an empty commit when a prompt makes no changes.
- If a push fails, report the failure and leave the local commit intact so it can be pushed later.
