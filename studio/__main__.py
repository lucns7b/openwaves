import argparse
import os
from pathlib import Path
import sys

from .backup import backup, instance_lock, restore
from .server import LocalServer
from .service import Studio
from .store import Invalid, Store, home_path


def main():
    parser = argparse.ArgumentParser(description="OpenWaves · estúdio local")
    commands = parser.add_subparsers(dest="command")
    commands.add_parser("serve")
    commands.add_parser("backup").add_argument("destino",type=Path)
    commands.add_parser("restore").add_argument("arquivo",type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    home = home_path()
    if args.command == "restore":
        restore(args.arquivo,home)
        print(f"Estúdio recuperado em {home}")
        return
    with instance_lock(home):
        if args.command == "backup":
            if not (home/"studio.sqlite3").is_file():
                raise Invalid("Nenhum estúdio encontrado nesta pasta.")
            print(backup(Store(home),args.destino))
            return
        address = os.environ.get("OPENWAVES_BIND","127.0.0.1")
        if address not in {"localhost","127.0.0.1","0.0.0.0"} or (address=="0.0.0.0" and not Path("/.dockerenv").exists()):
            raise Invalid("O estúdio deve escutar no loopback. Em Docker, publique a porta somente em 127.0.0.1.")
        port = int(os.environ.get("OPENWAVES_PORT","8765"))
        with LocalServer((address,port),Studio(home)) as server:
            print(f"OpenWaves em http://localhost:{port} | Credencial local em {home/'admin-login.txt'}",flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    try:
        main()
    except (Invalid,OSError,ValueError) as error:
        sys.exit(str(error))
