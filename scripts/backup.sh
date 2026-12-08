#!/usr/bin/env sh
set -eu
umask 077
mkdir -p backups
backup_file="backups/yanxia-$(date -u +%Y%m%dT%H%M%SZ).sql"
# 不把数据库密码拼到命令行，也不把 root 凭据写入备份。
docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysqldump --user="$MYSQL_USER" --single-transaction --no-tablespaces --set-gtid-purged=OFF "$MYSQL_DATABASE"' > "$backup_file"
printf '备份已写入 %s\n' "$backup_file"
