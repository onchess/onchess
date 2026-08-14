import { Rollup } from "@cartesi/rollup";
import type { State } from "@onchess/core";
import { createChess } from "@onchess/core/rollup";
import { getConfig } from "./config.js";

// load configuration for the chain
const chainId = Number.parseInt(process.env.CHAIN_ID ?? "31337", 10);
console.log(
    `starting application for chain ${chainId} with the following configuration`,
);

const config = getConfig(chainId);
console.log(config);

// create chess app
const initialState: State = {
    config,
    games: {},
    lobby: {},
    players: {},
    rake: "0",
    vouchers: [],
    isShutdown: false,
};
// open the rollup device and process requests until the machine is halted
const rollup = new Rollup();
rollup.run({ advance: createChess(initialState) }).catch((e) => {
    console.error(e);
    process.exit(1);
});
