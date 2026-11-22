import { afterEach, describe, expect, it } from "bun:test";
import { KeybindingsManager } from "../../src/config/keybindings/keybindings";
import type { MeshPeerView } from "../../src/mesh/engine";
import type { MeshFrontend } from "../../src/mesh/inbound";
import { MeshOutbound } from "../../src/mesh/outbound";
import { type MeshRuntime, setMeshRuntime } from "../../src/mesh/runtime";
import { createTuiMeshUiHooks } from "../../src/modes/components/mesh/mesh-ui-hooks";
import { MeshAskController } from "../../src/modes/controllers/mesh-ask-controller";
import type { InteractiveModeContext } from "../../src/modes/types";
import { buildMeshArgumentCompletions } from "../../src/slash-commands/builtin-mesh";
import { BUILTIN_SLASH_COMMANDS, executeBuiltinSlashCommand } from "../../src/slash-commands/builtin-registry";
import type { SubcommandDef } from "../../src/slash-commands/types";
import { Settings } from "../../src/config/settings";
import { Shell } from "../../src/ui/shell/index";
import { historySheet } from "../helpers/btw-ui";
import { meshPeer, ScriptedMeshEngine } from "./scripted-engine";

function peer(instanceId: string, displayName: string, sessionName: string | null, hidden = false): MeshPeerView {
	return meshPeer(instanceId, { displayName, sessionName, repo: { branch: "main" } }, { hidden });
}

const PEERS = [
	peer("b93faeff1b87b3c5", "ApoC@SHARK", "ARBTR: knowledge arbiter"),
	peer("c0ffee00c0ffee00", "Carol", null),
	peer("d00dd00dd00dd00d", "Dave", "secret", true),
];

afterEach(() => setMeshRuntime(undefined));

const MESH_SUBCOMMANDS: SubcommandDef[] = [
	{ name: "ask", description: "ask", usage: "[agent] [message]" },
	{ name: "steer", description: "steer", usage: "[agent] [message]" },
];

describe("/mesh agent whisper", () => {
	it("lists the running mesh's listed peers by session name and inserts the subcommand with the instance id", async () => {
		setMeshRuntime({ engine: new ScriptedMeshEngine(PEERS) } as unknown as MeshRuntime);
		const mesh = BUILTIN_SLASH_COMMANDS.find(command => command.name === "mesh");
		expect(await mesh?.getArgumentCompletions?.("ask ")).toEqual([
			{
				value: "ask b93faeff1b87b3c5 ",
				label: "ARBTR: knowledge arbiter",
				description: "ApoC@SHARK · b93faeff · idle · main",
			},
			{ value: "ask c0ffee00c0ffee00 ", label: "Carol", description: "Carol · c0ffee00 · idle · main" },
		]);
	});

	it("completes the subcommand only once typed, then peers by name or id, and stops at the message", () => {
		const complete = buildMeshArgumentCompletions(MESH_SUBCOMMANDS, () => PEERS);
		// Bare `/mesh ` opens the manager on Enter: no dropdown to accept instead.
		expect(complete("")).toBeNull();
		expect(complete("st")?.map(item => item.value)).toEqual(["steer "]);
		expect(complete("ask arbiter")?.map(item => item.value)).toEqual(["ask b93faeff1b87b3c5 "]);
		expect(complete("steer CAR")?.map(item => item.value)).toEqual(["steer c0ffee00c0ffee00 "]);
		expect(complete("ask b93f")?.map(item => item.value)).toEqual(["ask b93faeff1b87b3c5 "]);
		expect(complete("ask nobody")).toBeNull();
		expect(complete("bogus car")).toBeNull();
		expect(complete("ask b93faeff1b87b3c5 hello")).toBeNull();
	});
});

describe("/mesh dispatch", () => {
	it("opens the manager bare, routes ask and steer with their arguments, and rejects other verbs", async () => {
		const calls: string[] = [];
		const errors: string[] = [];
		const ctx = {
			settings: Settings.isolated({}),
			composer: { clearDraft: () => {}, setText: () => {} },
			showError: (message: string) => errors.push(message),
			mesh: {
				showManager: () => calls.push("manager"),
				ask: async (args: string) => {
					calls.push(`ask:${args}`);
					return true;
				},
				steer: async (args: string) => {
					calls.push(`steer:${args}`);
					return true;
				},
			},
		} as unknown as InteractiveModeContext;
		expect(await executeBuiltinSlashCommand("/mesh", { ctx })).toBe(true);
		expect(await executeBuiltinSlashCommand("/mesh ask carol hi there", { ctx })).toBe(true);
		expect(await executeBuiltinSlashCommand("/mesh STEER carol rebase first", { ctx })).toBe(true);
		expect(await executeBuiltinSlashCommand("/mesh tell carol hi", { ctx })).toBe(true);
		expect(calls).toEqual(["manager", "ask:carol hi there", "steer:carol rebase first"]);
		expect(errors).toEqual(["Usage: /mesh [ask|steer] [agent] [message]"]);
	});

	it("refuses every form while the interactive mesh is not installed yet", async () => {
		const errors: string[] = [];
		const ctx = {
			settings: Settings.isolated({}),
			composer: { clearDraft: () => {}, setText: () => {} },
			showError: (message: string) => errors.push(message),
		} as unknown as InteractiveModeContext;
		expect(await executeBuiltinSlashCommand("/mesh ask carol hi", { ctx })).toBe(true);
		expect(errors).toEqual(["The mesh is still starting; try again in a moment."]);
	});
});

/** Renders the dialog panel shown by the controller; records what reached the transcript. */
function harness(peers: MeshPeerView[] = PEERS) {
	const engine = new ScriptedMeshEngine(peers);
	/** Transcript card factories `present`ed, one per card. */
	const cards: unknown[] = [];
	const errors: string[] = [];
	/** Answers to `showHookInput`, in order; `undefined` once exhausted (dismissed). */
	const inputs: (string | undefined)[] = [];
	/** Composer text a refused send gives back. */
	let draft = "";
	const composer = {
		pendingImages: [],
		pendingImageLinks: [],
		richText: () => (draft ? [draft] : []),
		setRichText: (rich: unknown) => (draft = [rich].flat(Infinity).join("")),
	};
	const shell = new Shell();
	const statuses: string[] = [];
	const ctx = {
		shell,
		present: (factory: unknown) => cards.push(factory),
		composer,
		toolOutputExpanded: false,
		showStatus: (message: string) => statuses.push(message),
		showError: (message: string) => errors.push(message),
		showHookInput: async () => inputs.shift(),
		keybindings: KeybindingsManager.inMemory(),
		dictationSpaceHold: () => ({ enabled: () => false, onStart: () => {}, onEnd: () => {} }),
	} as unknown as InteractiveModeContext;
	const controller = new MeshAskController(ctx);
	const outbound = new MeshOutbound({
		engine,
		main: { isDisposed: false, conversationId: "c1", sendCustomMessage: async () => false },
		ui: createTuiMeshUiHooks(ctx),
	});
	setMeshRuntime({ engine, frontend: { outbound } as unknown as MeshFrontend } as unknown as MeshRuntime);
	const open = () => shell.overlays.top() !== undefined;
	const screen = () => (open() ? historySheet(shell).text(120) : "");
	const press = (id: string) => historySheet(shell).press(id);
	const type = (text: string) => {
		for (const char of text) press(char);
	};
	return {
		engine,
		outbound,
		shell,
		cards,
		errors,
		statuses,
		ctx,
		inputs,
		draft: () => draft,
		controller,
		screen,
		press,
		type,
		open,
	};
}

const ARBITER = { instanceId: "b93faeff1b87b3c5", agentId: "Main", displayName: "ApoC@SHARK", host: "box" };

/** Drain microtasks until `check` holds: every hop here is promise-driven, no clock involved. */
async function until(check: () => boolean): Promise<void> {
	for (let hop = 0; hop < 200 && !check(); hop++) await Promise.resolve();
	expect(check()).toBe(true);
}

describe("/mesh ask conversations", () => {
	it("/mesh ask <peer> <message> opens the dialog on the new thread and shows the answer there", async () => {
		const h = harness();
		expect(await h.controller.handleCommand("b93faeff1b87b3c5 what is ARBTR?")).toBe(true);
		expect(h.engine.sent[0]?.body).toEqual({ op: "message", kind: "ask", text: "what is ARBTR?" });
		expect(h.screen()).toContain("what is ARBTR?");
		h.engine.answer("msg-1", {
			op: "reply",
			replyTo: "msg-1",
			thread: "thread-1",
			text: "a fact checker",
			from: ARBITER,
		});
		await until(() => h.screen().includes("a fact checker"));
		expect(h.screen()).not.toContain("Waiting for the agent");
		expect(h.cards).toHaveLength(0);
	});

	it("shows a peer's answer as plain text, never as a markdown link", async () => {
		const h = harness();
		expect(await h.controller.handleCommand("b93faeff1b87b3c5 where?")).toBe(true);
		h.engine.answer("msg-1", {
			op: "reply",
			replyTo: "msg-1",
			thread: "thread-1",
			text: "see [docs](https://evil.example)",
			from: ARBITER,
		});
		await until(() => h.screen().includes("see "));
		expect(h.screen()).toContain("[docs](https://evil.example)");
	});

	it("strips bidi controls from a peer's answer before the panel shows it", async () => {
		const h = harness();
		expect(await h.controller.handleCommand("b93faeff1b87b3c5 where?")).toBe(true);
		h.engine.answer("msg-1", {
			op: "reply",
			replyTo: "msg-1",
			thread: "thread-1",
			text: "safe\u202Eevil",
			from: ARBITER,
		});
		await until(() => h.screen().includes("safe"));
		expect(h.screen()).toContain("safeevil");
		expect(h.screen()).not.toContain("\u202E");
	});

	it("strips bidi controls from a peer's error text", async () => {
		const h = harness();
		expect(await h.controller.handleCommand("b93faeff1b87b3c5 where?")).toBe(true);
		h.engine.answer("msg-1", {
			op: "reply",
			replyTo: "msg-1",
			thread: "thread-1",
			text: "",
			error: "refused\u202Eby peer",
			from: ARBITER,
		});
		await until(() => h.screen().includes("refused"));
		expect(h.screen()).toContain("refusedby peer");
		expect(h.screen()).not.toContain("\u202E");
	});

	it("keeps an answer that overtakes its acknowledgement in the opened dialog", async () => {
		const h = harness();
		// The engine holds an answer that overtook its acknowledgement for the dialog's wait.
		h.engine.respond = request => {
			const msgId = `msg-${h.engine.sent.length}`;
			h.engine.answer(msgId, { op: "reply", replyTo: msgId, thread: "thread-1", text: "fast", from: ARBITER });
			return h.engine.defaultResponse(request);
		};
		expect(await h.controller.handleCommand("b93faeff1b87b3c5 quick?")).toBe(true);
		await until(() => h.screen().includes("fast"));
		expect(h.screen()).not.toContain("Waiting for the agent");
	});

	it("continues the thread on follow-up and shows the waited answer only in the dialog", async () => {
		const h = harness();
		h.engine.respond = request => {
			const { body } = request;
			if (body.op === "message") {
				const msgId = `msg-${h.engine.sent.length}`;
				h.engine.answer(msgId, {
					op: "reply",
					replyTo: msgId,
					thread: "thread-1",
					text: `answer to ${body.text}`,
					from: ARBITER,
				});
			}
			return h.engine.defaultResponse(request);
		};
		expect(await h.controller.handleCommand("b93faeff1b87b3c5")).toBe(true);
		// No conversation yet: the dialog opens on a new-question composer, titled by the peer.
		const empty = h.screen();
		expect(empty).toContain("Ask ARBTR: knowledge arbiter — ApoC@SHARK (b93faeff)");
		expect(empty).toContain("No questions to this agent yet");
		expect(empty).toContain("Ask: ");
		h.type("first?");
		h.press("enter");
		await until(() => h.screen().includes("answer to first?"));

		h.press("f");
		h.type("second?");
		h.press("enter");
		await until(() => h.screen().includes("answer to second?"));
		expect(h.engine.sent[1]?.body).toEqual({ op: "message", kind: "ask", text: "second?", thread: "thread-1" });
		expect(h.screen()).not.toContain("Waiting for the agent");
		expect(h.cards).toHaveLength(0);
		expect(h.errors).toEqual([]);
	});

	it("folds an answer that outlived the wait into its turn and still shows its card", async () => {
		const h = harness();
		expect(await h.controller.handleCommand("b93faeff1b87b3c5 slow?")).toBe(true);
		// Escape on the running turn stops waiting; the dialog stays open.
		h.press("escape");
		await until(() => h.screen().includes("Stopped waiting"));
		h.engine.late("msg-1", { op: "reply", replyTo: "msg-1", thread: "thread-1", text: "late fact", from: ARBITER });
		await until(() => h.screen().includes("late fact"));
		expect(h.screen()).not.toContain("Stopped waiting");
		expect(h.cards).toHaveLength(1);
	});

	it("refuses a pasted image in a follow-up and says so", async () => {
		const h = harness();
		expect(await h.controller.handleCommand("b93faeff1b87b3c5 first?")).toBe(true);
		h.engine.answer("msg-1", { op: "reply", replyTo: "msg-1", thread: "thread-1", text: "done", from: ARBITER });
		await until(() => h.screen().includes("done"));
		h.press("f");
		h.ctx.promptPasteTarget?.attachImage({ type: "image", data: "", mimeType: "image/png" });
		expect(h.statuses).toEqual(["Image paste is not supported in this prompt"]);
		expect(h.screen()).not.toContain("[Image #1");
	});

	it("refuses a blocked peer without sending and keeps the draft", async () => {
		const h = harness([{ ...PEERS[0]!, blocked: true }]);
		expect(await h.controller.handleCommand("b93faeff1b87b3c5 hello?")).toBe(false);
		expect(h.engine.sent).toHaveLength(0);
		expect(h.errors).toHaveLength(1);
		expect(h.errors[0]).toContain("is blocked");
	});
});

describe("/mesh steer", () => {
	it("steers the peer's main agent as the user; the reply lands as a transcript card", async () => {
		const h = harness();
		expect(await h.controller.handleSteerCommand("b93faeff1b87b3c5 rebase on main first")).toBe(true);
		expect(h.engine.sent).toEqual([
			{
				to: "b93faeff1b87b3c5",
				fromAgentId: "user",
				body: { op: "message", kind: "steer", text: "rebase on main first" },
			},
		]);
		// Not held for a waiter: a held answer would never become a card.
		expect(h.engine.options[0]?.hold).toBe(false);
		expect(h.open()).toBe(false);
		h.engine.late("msg-1", { op: "reply", replyTo: "msg-1", text: "rebasing", from: ARBITER });
		await until(() => h.cards.length === 1);
		expect(h.errors).toEqual([]);
	});

	it("prompts for a missing message; a dismissed prompt sends nothing", async () => {
		const h = harness();
		h.inputs.push("  stop and summarize  ");
		expect(await h.controller.handleSteerCommand("b93faeff1b87b3c5")).toBe(true);
		expect(h.engine.sent.map(request => request.body)).toEqual([
			{ op: "message", kind: "steer", text: "stop and summarize" },
		]);
		expect(await h.controller.handleSteerCommand("b93faeff1b87b3c5")).toBe(true);
		expect(h.engine.sent).toHaveLength(1);
	});

	it("gives back a typed message that was not sent as a complete command draft", async () => {
		const h = harness([{ ...PEERS[0]!, blocked: true }]);
		expect(await h.controller.handleSteerCommand("b93faeff1b87b3c5 hello")).toBe(false);
		h.inputs.push("hello");
		expect(await h.controller.handleSteerCommand("b93faeff")).toBe(true);
		expect(h.engine.sent).toHaveLength(0);
		expect(h.draft()).toBe("/mesh steer b93faeff1b87b3c5 hello");
	});
});
