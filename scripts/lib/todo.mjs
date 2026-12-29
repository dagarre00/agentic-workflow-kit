/** Reads docs/wiki/todo.md. A todo's ID is the branch it will be built on, so taking it means creating that branch on origin. */
export const TODO_FILE = "docs/wiki/todo.md";
export const TYPES = ["feat", "fix", "refactor", "docs", "chore", "test", "ci"];
export const isBranchName = (name) => new RegExp(`^(${TYPES.join("|")})/[a-z0-9][a-z0-9._-]*$`).test(name);

/** Open items outside code blocks, as { id, text }. `id` is null when the item doesn't start with a valid one. */
export function parseTodos(markdown) {
  const todos = [];
  let inCode = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.trim().startsWith("```")) inCode = !inCode;
    const item = !inCode && /^\s*[-*] \[ \]\s+(.*)$/.exec(line);
    if (!item) continue;
    const [, id, text] = /^`([^`]+)`:?\s*(.*)$/.exec(item[1]) ?? [];
    todos.push(isBranchName(id ?? "") ? { id, text } : { id: null, text: item[1] });
  }
  return todos;
}
