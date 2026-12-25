"""S5 entry point; execution and frozen resume logic live in drive.py."""
import sys
from drive import main

if __name__ == '__main__':
 sys.exit(main(['ab', *sys.argv[1:]]))
