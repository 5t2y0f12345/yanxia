// 使用部署账号运行 PM2；不要将密钥写进此文件。
module.exports = {
  apps: [{
    name: 'yanxia-api',
    cwd: __dirname,
    script: 'server/index.js',
    args: '--host 127.0.0.1 --port 3001',
    node_args: '--env-file=.env --max-old-space-size=256',
    instances: 1,
    exec_mode: 'fork',
    max_memory_restart: '384M',
    kill_timeout: 90000,
    restart_delay: 3000,
    time: true,
    env: { NODE_ENV: 'production' },
  }],
};
