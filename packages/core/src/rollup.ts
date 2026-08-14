// The machine half of the application: everything that talks to the Cartesi
// rollup device. This is the only module of the package that may import
// `@cartesi/rollup` — a Node-only native addon — which is why it is a separate
// entry point (`@onchess/core/rollup`) instead of part of the isomorphic
// `@onchess/core` the browser imports.
import { decodeDeposit } from "@cartesi/codec";
import type { AdvanceRequest, AdvanceRequestHandler } from "@cartesi/rollup";
import { type Action, combineSlices, configureStore } from "@reduxjs/toolkit";
import { bytesToHex, decodeFunctionData, getAddress, stringToHex } from "viem";
import { ABI } from "./abi.js";
import type { ChessSlice, Config, State } from "./index.js";
import chessSlice from "./index.js";
import { bigIntReplacer } from "./util.js";

/**
 * Function to create a redux action from a Cartesi rollups advance request
 * @param chess chess slice
 * @returns new action
 */
const makeActionCreator = (config: Config, chess: ChessSlice) => {
    const {
        cancel,
        claim,
        create,
        deposit,
        join,
        move,
        resign,
        setRakeDivider,
        shutdown,
        transferOwnership,
        upgrade,
        withdraw,
        withdrawRake,
    } = chess.actions;

    return (request: AdvanceRequest): Action | undefined => {
        // The request carries the input plus its metadata, side by side. The
        // rest here is what every action gets as its `RequestMetadata`, so this
        // is also where the isomorphic `RequestMetadata` (derived from
        // `@cartesi/codec`'s `EvmAdvance`) is checked against the device's own
        // `AdvanceRequest`: should the two ever drift, this stops compiling.
        const { payload, type: _type, ...metadata } = request;

        // handle deposits made through any of the rollups portals
        const parsed = decodeDeposit(request);
        if (parsed) {
            if (
                parsed.type === "Erc20Deposit" &&
                getAddress(parsed.token) === getAddress(config.token.address)
            ) {
                return deposit({
                    metadata,
                    amount: parsed.value.toString(),
                    sender: parsed.sender,
                });
            }

            // deposit of an asset the application does not accept
            return;
        }

        // handle other inputs. The rollup device delivers the input as a
        // Buffer, but viem's decodeFunctionData expects a hex string — passing
        // the Buffer directly makes viem read a byte-array selector that never
        // matches the ABI ("Encoded function signature ... not found on ABI").
        const { args, functionName } = decodeFunctionData({
            abi: ABI,
            data: bytesToHex(payload),
        });

        switch (functionName) {
            case "create": {
                const [bet, timeControl, minRating, maxRating] = args;
                return create({
                    metadata,
                    bet: bet.toString(),
                    timeControl,
                    minRating,
                    maxRating,
                });
            }

            case "cancel": {
                const [address] = args;
                return cancel({ address, metadata });
            }

            case "move": {
                const [address, m] = args;
                return move({ metadata, address, move: m });
            }

            case "resign": {
                const [address] = args;
                return resign({ metadata, address });
            }

            case "claim": {
                const [address] = args;
                return claim({ metadata, address });
            }

            case "join": {
                const [address] = args;
                return join({ metadata, address });
            }

            case "withdraw": {
                const [amount] = args;
                return withdraw({ metadata, amount: amount.toString() });
            }

            case "withdrawRake": {
                return withdrawRake({ metadata });
            }

            case "setRakeDivider": {
                const [value] = args;
                return setRakeDivider({ metadata, value });
            }

            case "shutdown": {
                return shutdown({ metadata });
            }

            case "transferOwnership": {
                const [newOwner] = args;
                return transferOwnership({ metadata, newOwner });
            }

            case "upgrade": {
                const [dapp] = args;
                return upgrade({ metadata, dapp });
            }
        }
    };
};

/**
 * Create the advance request handler of the chess application.
 * @param initialState state the application starts from
 * @returns handler to be given to `Rollup.run` (directly, or composed with
 * others through `chain`/`broadcast`)
 */
export const createChess = (initialState: State): AdvanceRequestHandler => {
    // create chess slice
    const slice = chessSlice(initialState);

    // create a store
    const reducer = combineSlices(slice);
    const store = configureStore({
        reducer,
        // Actions carry the advance request metadata, whose fields (chainId,
        // blockTimestamp, index, ...) are bigints — intentionally non-plain, and
        // serialized for notices via bigIntReplacer. Disable RTK's dev-only
        // checks: they would flag those bigints and, more importantly, re-traverse
        // the whole state/action on every dispatch inside the deterministic machine.
        middleware: (getDefaultMiddleware) =>
            getDefaultMiddleware({
                serializableCheck: false,
                immutableCheck: false,
            }),
    });
    const actionCreator = makeActionCreator(initialState.config, slice);

    // handler for game actions
    return (request, rollup) => {
        // create a redux action from the rollups advance request
        const action = actionCreator(request);

        if (action) {
            console.log(`Processing action '${action.type}'`);

            // keep track of vouchers before action processing
            const voucherCount = store.getState().chess.vouchers.length;

            // dispatch action to store
            const processedAction = store.dispatch(action);

            // get updated state
            const state = store.getState();

            // always emit a notice with current state as a json string
            rollup.emitNotice(
                stringToHex(JSON.stringify(state, bigIntReplacer)),
            );

            // emit second notice with processed action
            rollup.emitNotice(
                stringToHex(JSON.stringify(processedAction, bigIntReplacer)),
            );

            // submit vouchers created during action processing
            for (let i = voucherCount; i < state.chess.vouchers.length; i++) {
                rollup.emitVoucher(state.chess.vouchers[i]);
            }

            return true;
        }

        // if no action was created, reject the request
        console.error("Rejecting unknown action", request.payload);
        return false;
    };
};
