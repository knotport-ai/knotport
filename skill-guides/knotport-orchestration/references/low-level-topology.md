# Low-level topology

```text
KNOTPORT terminal create --worktree active --title <task_name> --command "<agent_command>" --json
KNOTPORT terminal wait --terminal <handle> --for tui-idle --timeout-ms 60000 --json
KNOTPORT orchestration dispatch --task <task_id> --to <handle> --inject
```

To give a Task to a terminal or chat Knotport did not start:

```text
KNOTPORT orchestration worker-start --task <task_id> --terminal <handle> --json
```
