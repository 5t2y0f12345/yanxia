#!/usr/bin/env sh
set -eu
umask 077
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$script_dir/.."
mkdir -p backups
backup_file="backups/yanxia-$(date -u +%Y%m%dT%H%M%SZ).sql"
partial_file="$backup_file.partial"
trap 'rm -f "$partial_file" "$partial_file.gz"' EXIT HUP INT TERM
docker compose -f compose.mysql.yaml exec -T db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysqldump --user="$MYSQL_USER" --single-transaction --no-tablespaces --set-gtid-purged=OFF "$MYSQL_DATABASE"' > "$partial_file"
test -s "$partial_file"
gzip "$partial_file"
mv "$partial_file.gz" "$backup_file.gz"
printf '备份成功：%s.gz\n' "$backup_file"
