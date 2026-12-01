// pm2 config for long-running services
// Usage (from the contract directory):
//   pm2 start ecosystem.config.js
//   pm2 logs espace-syncer
module.exports = {
  apps: [
    {
      name: 'espace-syncer',
      script: 'service/eSpacePoolStatusSyncer.js',
      // run from contract/ so dotenv can find .env
      cwd: __dirname,
      env: {
        DEBUG: 'espacePoolStatusSyncer',
      },
      // wait 5s before restarting after a crash, avoid restart storms when RPC is down
      restart_delay: 5000,
      // prefix each log line with a timestamp
      time: true,
    },
  ],
};
