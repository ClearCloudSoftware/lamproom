Break the approved spec into tasks with the task-breakdown skill, which is loaded for you.

1. The spec is the `specs/<slug>/` folder your inputs name: `PRODUCT.md`, `TECH.md`, and the spec review among your inputs, which a person has read and approved.
2. Write the tasks to `TASKS.md` in that folder, in the shape Lamproom's backlog import reads:
   - a `## ` heading per group, with no text of its own (a group heading with text becomes a task too);
   - under it, a `### ` heading per task, the task's description below it, then `#### Acceptance criteria` with one bullet per criterion.

   Put any note for the reader above the first `## `.
3. Each task later runs through `feature.yaml` on its own branch, and its triage reads only the task's text and the repository. So each description names the spec folder and the rules it covers.
4. In your output file, give the path, the number of tasks, and the order to run them in.
