import { expect, it } from "vitest";
import { loadCommitMessageHistory, recordCommitMessage } from "./commitMessageHistory";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

it("keeps recent full messages per repository, deduplicates and caps the history", () => {
  const local = storage();
  let history: string[] = [];
  history = recordCommitMessage("repo-a", history, "first\nbody", local);
  history = recordCommitMessage("repo-a", history, "second", local);
  history = recordCommitMessage("repo-a", history, "first\nbody", local);
  expect(history).toEqual(["first\nbody", "second"]);
  expect(loadCommitMessageHistory("repo-a", local)).toEqual(history);
  expect(loadCommitMessageHistory("repo-b", local)).toEqual([]);

  for (let index = 0; index < 55; index++)
    history = recordCommitMessage("repo-a", history, "message " + index, local);
  expect(history).toHaveLength(50);
  expect(history[0]).toBe("message 54");
});

it("ignores malformed history and storage write failures", () => {
  expect(loadCommitMessageHistory("repo", { getItem: () => "not json" })).toEqual([]);
  expect(
    recordCommitMessage("repo", [], "message", {
      setItem: () => {
        throw new Error("storage unavailable");
      },
    }),
  ).toEqual(["message"]);
});
