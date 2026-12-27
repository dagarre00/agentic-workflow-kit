# Agentic Workflow Kit: decisions after the audit
Respondent: Owner · 2026-12-27

Added with the answers: "Make sure to keep everything harness agnostic. This will be used mostly in agy"

1. Who is this kit for over the next few months?
   - Me and a small team

2. Which of these do you actually use?
   - Claude Code
   - Google Antigravity
   - Windows

3. What should the command guard promise?
   - Catch accidents, and say so

4. How should main be protected for real?
   - Make the repo public

5. When RTK rewrites a command, should you still be asked to approve it?
   - Remove RTK from the kit's hook

6. What should the README say about saving tokens?
   - State only what was measured

7. How much should load into every session?
   - Trim to about 1,000 tokens

8. When should the agent hand work to a subagent?
   - Only for big or noisy work

9. How many AI review rounds should a pull request get?
   - One by default, up to three for risky changes

10. What should cleanup do when a worktree still holds unsaved work?
   - Stop and list what would be lost

11. How should the kit be added to an existing project?
   - A small installer that merges and never overwrites

12. Which fixes should I make first?
   - run-quiet reports PASS when a command is killed
   - The secret check misses secrets in large commits
   - Worktree cleanup deletes unsaved work
   - The guard blocks the kit's own worktree commands
   - The GitHub protection setup sends the wrong data types
   - doctor passes when safety layers are missing
   - HTML template fixes
