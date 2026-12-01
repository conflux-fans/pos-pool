/* eslint-disable node/no-unsupported-features/es-syntax */
/* eslint-disable node/no-unpublished-require */
/* eslint-disable prefer-const */
/* eslint-disable no-unused-vars */
/* eslint-disable prettier/prettier */
require('dotenv').config();
const debug = require('debug')('espacePoolStatusSyncer');
const { Conflux, Drip } = require("js-conflux-sdk");
const coreBridgeInfo = require("../artifacts/contracts/eSpacePoolBridge.sol/CoreBridge.json");
const { loadPrivateKey } = require('../utils/index');
const { dingAlert } = require('../utils/dingAlert');

const conflux = new Conflux({
  url: process.env.CFX_RPC_URL,
  networkId: parseInt(process.env.CFX_NETWORK_ID),
  timeout: 60 * 1000, // RPC request timeout, avoid hanging forever
});

// NOTE: make sure sender account have enough balance to pay gasFee and storageFee
const account = conflux.wallet.addPrivateKey(loadPrivateKey());

const coreBridge = conflux.Contract({
  abi: coreBridgeInfo.abi,
  address: process.env.CORE_BRIDGE,
});

const sendTxMeta = {
  from: account.address,
//   gasPrice: Drip.fromGDrip(300),
};

// Run a task periodically: errors are caught (so a timeout won't kill the process),
// and a new round won't start while the previous one is still running.
function runInterval(name, task, interval) {
  let running = false;
  const tick = async () => {
    if (running) {
      debug(`${name}: previous round still running, skip`);
      return;
    }
    running = true;
    try {
      await task();
    } catch (e) {
      console.log(new Date().toISOString(), `${name} error: `, e);
    } finally {
      running = false;
    }
  };
  setInterval(tick, interval);
}

async function syncAPYandClaimInterest() {
  // check and alert
  try {
    await checkBalance();
  } catch (e) {
    console.log('checkBalance error: ', e);
  }

  let interest = await coreBridge.queryInterest();
  debug('syncAPYandClaimInterest: ', interest);
  if (interest === 0n) return;
  const receipt = await coreBridge
    .syncAPYandClaimInterest()
    .sendTransaction(sendTxMeta)
    .executed();

  debug(`syncAPYandClaimInterest finished: `, receipt.transactionHash, receipt.outcomeStatus);
}

async function syncPosVoteStatus() {
  try {
    let crossingVotes = await coreBridge.queryCrossingVotes();
    debug('crossStake: ', crossingVotes);
    if (crossingVotes > 0) {
      const receipt = await coreBridge
        .crossStake()
        .sendTransaction(sendTxMeta)
        .executed();
      debug(`crossStake finished: `, receipt.transactionHash, receipt.outcomeStatus);
    }
  } catch (e) {
    console.log('crossingVotes error: ', e);
  }

  try {
    let userSummary = await coreBridge.queryUserSummary();
    debug('withdrawVotes: ', userSummary.unlocked);
    let unlocked = Number(userSummary.unlocked);
    while(unlocked > 0) {
      const thisTime = unlocked >= 2 ? 2 : 1;
      const receipt = await coreBridge
        .withdrawVotesByVotes(thisTime)
        .sendTransaction(sendTxMeta)
        .executed();
      debug(`withdrawVotes finished: `, receipt.transactionHash, receipt.outcomeStatus);

      unlocked -= thisTime;
    }
  } catch(e) {
    console.log('withdrawVotes error: ', e);
  }

  try {
    let unstakeLen = await coreBridge.queryUnstakeLen();
    debug('handleUnstake: ', unstakeLen);
    let userSummary = await coreBridge.queryUserSummary();
    if (unstakeLen > 0 && userSummary.locked > 0) {
      for(let i = 0; i < unstakeLen; i++) {
        const receipt = await coreBridge
          .handleOneUnstake()
          .sendTransaction(sendTxMeta)
          .executed();
          debug(`handleUnstake finished: `, receipt.transactionHash, receipt.outcomeStatus);
      }
    }
  } catch (e) {
    console.log("unstake error: ", e);
  }
}

async function checkBalance() {
  let balance = await conflux.cfx.getBalance(account.address);
  let oneCfx = Drip.fromCFX(1);
  if (balance < BigInt(oneCfx)) {
    dingAlert('eSpacePoolStatusSyncer: ' + `${account.address} balance is not enough`);
  }
}

async function main() {
  try {
    runInterval('syncAPYandClaimInterest', syncAPYandClaimInterest, 1000 * 60 * 30); // 30 minutes once
    runInterval('syncPosVoteStatus', syncPosVoteStatus, 1000 * 60 * 5);
    console.log('==== eSpacePool Crossing Tasks Started ====');
  } catch (e) {
    console.log(e);
  }
}

// Last line of defense: log instead of exiting on any unexpected async error
process.on('unhandledRejection', (reason) => {
  console.log(new Date().toISOString(), 'unhandledRejection: ', reason);
});
process.on('uncaughtException', (err) => {
  console.log(new Date().toISOString(), 'uncaughtException: ', err);
});

main().catch(console.log);