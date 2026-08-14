import { erc20PortalAddress } from "@cartesi/client/abi";
import type { AdvanceRequest, Rollup, Voucher } from "@cartesi/rollup";
import {
    type Hex,
    encodeFunctionData,
    encodePacked,
    getAddress,
    hexToString,
    toBytes,
} from "viem";
import { describe, expect, it } from "vitest";
import { ABI, type Config, type State, createPlayer } from "../src/index.js";
import { createChess } from "../src/rollup.js";

const token = "0xFBdB734EF6a23aD76863CbA6f10d0C5CBBD8342C";

const config: Config = {
    eloKFactor: 20,
    rakeDivider: 20,
    owner: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    token: {
        address: token,
        decimals: 18,
        name: "Test",
        symbol: "TEST",
    },
};

const initialState = (): State => ({
    config,
    games: {},
    isShutdown: false,
    lobby: {},
    players: {},
    rake: "0",
    vouchers: [],
});

const metadata = {
    chainId: 31337n,
    appContract: "0x0000000000000000000000000000000000000001",
    msgSender: "0x0000000000000000000000000000000000000002",
    blockNumber: 1n,
    blockTimestamp: 1700000000n,
    prevRandao: 0n,
    index: 0n,
} as const;

/**
 * Build an advance request the way the rollup device delivers it: metadata
 * fields side by side with the input, itself a Buffer.
 */
const advance = (
    payload: Hex,
    overrides: Partial<AdvanceRequest> = {},
): AdvanceRequest => ({
    type: "advance",
    ...metadata,
    payload: Buffer.from(toBytes(payload)),
    ...overrides,
});

/**
 * Minimal `Rollup` recording the outputs the handler emits.
 */
const createRollup = () => {
    const notices: Hex[] = [];
    const vouchers: Voucher[] = [];
    let index = 0n; // output index, as the device reports it
    const rollup = {
        emitNotice: (payload: Hex) => {
            notices.push(payload);
            return index++;
        },
        emitVoucher: (voucher: Voucher) => {
            vouchers.push(voucher);
            return index++;
        },
    } as unknown as Rollup;
    return { notices, rollup, vouchers };
};

/** Parse the state notice emitted by the handler. */
const parseState = (notice: Hex): State =>
    JSON.parse(hexToString(notice)).chess;

describe("createChess advance handler", () => {
    it("decodes a create input delivered as a Buffer payload", () => {
        const handler = createChess(initialState());
        const { notices, rollup } = createRollup();

        // the frontend encodes create(...) as a hex string; the rollup device
        // delivers the input to the machine as a Buffer
        const request = advance(
            encodeFunctionData({
                abi: ABI,
                functionName: "create",
                args: [0n, "1500", 0, 4000],
            }),
        );

        // before the Buffer->hex fix this rejected with
        // "Encoded function signature ... not found on ABI"
        expect(handler(request, rollup)).toBe(true);

        // the first notice carries the new state; it should hold the created game
        const state = parseState(notices[0]);
        expect(Object.keys(state.lobby)).toHaveLength(1);
        const challenge = Object.values(state.lobby)[0];
        expect(challenge.player).toBe(getAddress(metadata.msgSender));
        expect(challenge.timeControl).toBe("1500");
    });

    it("credits an ERC-20 deposit of the application token", () => {
        const handler = createChess(initialState());
        const { notices, rollup } = createRollup();

        // payload of the ERC-20 portal: token ‖ sender ‖ value ‖ execLayerData
        const request = advance(
            encodePacked(
                ["address", "address", "uint256"],
                [token, metadata.msgSender, 1000n],
            ),
            { msgSender: erc20PortalAddress },
        );

        expect(handler(request, rollup)).toBe(true);

        const state = parseState(notices[0]);
        expect(state.players[getAddress(metadata.msgSender)].balance).toBe(
            "1000",
        );
    });

    it("rejects an ERC-20 deposit of another token", () => {
        const handler = createChess(initialState());
        const { notices, rollup } = createRollup();

        const request = advance(
            encodePacked(
                ["address", "address", "uint256"],
                [
                    "0x0000000000000000000000000000000000000042",
                    metadata.msgSender,
                    1000n,
                ],
            ),
            { msgSender: erc20PortalAddress },
        );

        expect(handler(request, rollup)).toBe(false);
        expect(notices).toHaveLength(0);
    });

    it("rejects an input that does not decode against the ABI", () => {
        const handler = createChess(initialState());
        const { notices, rollup } = createRollup();

        expect(() => handler(advance("0xdeadbeef"), rollup)).toThrow();
        expect(notices).toHaveLength(0);
    });

    it("emits the vouchers created while processing an action", () => {
        const state = initialState();
        state.players[getAddress(metadata.msgSender)] = {
            ...createPlayer(getAddress(metadata.msgSender)),
            balance: "1000",
        };
        const handler = createChess(state);
        const { rollup, vouchers } = createRollup();

        const request = advance(
            encodeFunctionData({
                abi: ABI,
                functionName: "withdraw",
                args: [1000n],
            }),
        );

        expect(handler(request, rollup)).toBe(true);
        expect(vouchers).toHaveLength(1);
        expect(vouchers[0].destination).toBe(token);
    });
});
