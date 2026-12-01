/* eslint-disable @typescript-eslint/no-require-imports */
const { appendFileSync } = require("node:fs");
const { performance } = require("node:perf_hooks");
const { MongoClient } = require("mongoose").mongo;

// Only used in the isolated benchmark server. Never record commands or results.
const file = process.env.THANVI_PERF_COMMAND_LOG;
if (file) {
  const connect = MongoClient.prototype.connect;
  MongoClient.prototype.connect = function (...args) {
    this.monitorCommands = true;
    const log = ({ commandName, duration }) => {
      if (commandName !== "hello") appendFileSync(file, JSON.stringify({ at: performance.timeOrigin + performance.now(), commandName, duration }) + "\n");
    };
    this.on("commandSucceeded", log).on("commandFailed", log);
    return connect.apply(this, args);
  };
}
