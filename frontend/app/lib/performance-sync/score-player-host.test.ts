import { parseNotes, parseSeeked, parseTimeline, ScorePlayerHost } from "./score-player-host";

describe("score player host", () => {
  it("parses timeline, notes and seeked details defensively", () => {
    expect(parseTimeline({ durationMs: 10, occurrences: [{ occurrenceIndex: 0, measureIndex: 0, startMs: 0, endMs: 10, beatsMs: [0] }] }))
      .toEqual({ durationMs: 10, occurrences: [{ occurrenceIndex: 0, measureIndex: 0, startMs: 0, endMs: 10 }] });
    expect(parseTimeline({ durationMs: 10, occurrences: [{ startMs: "0" }] })).toBeNull();
    expect(parseNotes({ notes: [{ startMs: 0, endMs: 5, pitch: 60 }] })).toEqual([
      { startMs: 0, endMs: 5, pitch: 60, occurrenceIndex: 0, measureIndex: 0 },
    ]);
    expect(parseNotes({ notes: "x" })).toBeNull();
    expect(parseSeeked({ positionMs: 5, occurrenceIndex: 1, measureIndex: 0, measureFraction: 0.5, source: "controls" }))
      .toEqual({ positionMs: 5, occurrenceIndex: 1, measureIndex: 0, measureFraction: 0.5, source: "controls" });
    expect(parseSeeked({ positionMs: 5, measureIndex: null })).toMatchObject({ measureIndex: null, source: "score" });
  });

  it("sends commands to the frame and answers queries by request id, ignoring other sources", async () => {
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    const win = frame.contentWindow!;
    const posted: Array<Record<string, unknown>> = [];
    win.postMessage = ((message: Record<string, unknown>) => posted.push(message)) as Window["postMessage"];
    const events: string[] = [];
    const host = new ScorePlayerHost(() => frame, "p1", (event) => events.push(event.event));
    const deliver = (data: unknown, source: Window | null = win, origin = window.location.origin) =>
      window.dispatchEvent(new MessageEvent("message", { data, source, origin }));

    host.send("set-cursor", { value: 100 });
    expect(posted[0]).toEqual({ type: "ots-player:command", version: 1, playerId: "p1", command: "set-cursor", value: 100 });

    const answer = host.request("get-timeline", "timeline");
    const requestId = posted[1].requestId as string;
    const event = (detail: Record<string, unknown>, name = "timeline") => ({
      type: "ots-player:event", version: 1, playerId: "p1", event: name, detail,
    });
    deliver(event({ requestId, durationMs: 1 }), window);
    deliver(event({ requestId, durationMs: 2 }), win, "https://evil.example");
    deliver({ ...event({ requestId, durationMs: 3 }), playerId: "p2" });
    deliver(event({ requestId, durationMs: 4 }));
    await expect(answer).resolves.toEqual({ requestId, durationMs: 4 });

    deliver(event({}, "ready"));
    expect(events).toEqual(["ready"]);
    host.dispose();
    deliver(event({}, "ready"));
    expect(events).toEqual(["ready"]);
    frame.remove();
  });

  it("gives up on a query the player never answers", async () => {
    jest.useFakeTimers();
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    const host = new ScorePlayerHost(() => frame, "p1", () => {});
    const answer = host.request("get-note-events", "note-events", 1000);
    jest.advanceTimersByTime(1001);
    await expect(answer).rejects.toThrow(/did not answer/);
    host.dispose();
    jest.useRealTimers();
  });
});
