#!/bin/sh
# Starts ClickHouse with what the memory of the machine allows. It looks again at each start, so nobody has a setting to know:
# below 2 GB it takes small.xml on top of vigie.xml. A lower mem_limit in the Compose file counts as a smaller machine.
set -eu
here=$(dirname "$0")
to=/etc/clickhouse-server/config.d
has=$(awk '/^MemTotal/ { print int($2 / 1024) }' /proc/meminfo)
given=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo max)

cp "$here/vigie.xml" "$to/vigie.xml"
rm -f "$to/vigie_small.xml"
# A machine sold with 2 GB says a little less.
if [ "$has" -lt 1800 ] || { [ "$given" != max ] && [ "$given" -lt 700000000 ]; }; then
  cp "$here/small.xml" "$to/vigie_small.xml"
  # Under 1 GB, the system and Vigie need what is left.
  [ "$has" -ge 900 ] || sed -i 's/<max_server_memory_usage>[0-9]*/<max_server_memory_usage>340000000/' "$to/vigie_small.xml"
  echo "Vigie: small profile, this machine has $has MB of memory."
fi
# A Compose file from before this user has no such line, and Vigie then reads with its own.
if [ "${CLICKHOUSE_READER:-}" = vigie_reader ]; then
  sed "s/ON vigie\.\*/ON ${CLICKHOUSE_DB:-vigie}.*/" "$here/reader.xml" > /etc/clickhouse-server/users.d/vigie_reader.xml
else
  rm -f /etc/clickhouse-server/users.d/vigie_reader.xml
fi
exec /entrypoint.sh "$@"
