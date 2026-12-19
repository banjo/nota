import { describe, expect, test } from "vite-plus/test";
import { cardInput } from "../src/board/newCard.ts";

describe("cardInput", () => {
  const view = { where: { type: "plan", year: 2026 }, groupBy: "status" };

  test("where values and the column's value", () =>
    expect(cardInput(view, { kind: "value", value: "active" })).toEqual({
      properties: { type: "plan", year: 2026, status: "active" },
    }));

  test("No status leaves the key out, even when where names it", () =>
    expect(
      cardInput(
        { ...view, where: { ...view.where, status: "draft" } },
        { kind: "none", value: "" },
      ),
    ).toEqual({ properties: { type: "plan", year: 2026 } }));

  test("the column wins over where for the group_by key", () =>
    expect(
      cardInput(
        { where: { status: "draft" }, groupBy: "status" },
        { kind: "value", value: "done" },
      ),
    ).toEqual({ properties: { status: "done" } }));

  test("the view's tag", () =>
    expect(
      cardInput({ tag: "books", groupBy: "shelf" }, { kind: "value", value: "reading" }),
    ).toEqual({ properties: { shelf: "reading" }, tags: ["books"] }));

  test("nothing to set", () =>
    expect(cardInput({ groupBy: "status" }, { kind: "none", value: "" })).toEqual({}));
});
