import { describe, expect, it } from "vitest";
import { decideSign, addWord, signText } from "../lib/conversation";

describe("conversation messages", () => {
  it("does not add intent to isolated signs", () => {
    expect(signText("water")).toBe("Water");
    expect(signText("sick")).toBe("Sick");
    expect(signText("thankyou")).toBe("Thank you");
  });
  it("requires review for uncertain, malformed or ambiguous predictions", () => {
    for (const score of [0.28, 0.54, NaN]) {
      expect(decideSign("water", score, true, "").action).toBe("suggest");
    }
    expect(decideSign("hesheit", 0.99, true, "").action).toBe("suggest");
  });
  it("only speaks strong matches when opted in and the draft is empty", () => {
    expect(decideSign("yes", 0.8, true, "").action).toBe("speak");
    expect(decideSign("yes", 0.79, true, "").action).toBe("append");
    expect(decideSign("yes", 0.99, false, "").action).toBe("append");
    expect(decideSign("yes", 0.99, true, "Please").action).toBe("append");
  });
  it("keeps each word editable", () => {
    expect(addWord("  I need ", " water ")).toBe("I need water");
  });
});
