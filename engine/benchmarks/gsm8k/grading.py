"""Frozen strict final-#### numeric extraction, shared by long-input regressions."""
import re
from decimal import Decimal,InvalidOperation

def grade(text):
 matches=re.findall(r'####\s*([-+]?[0-9][0-9,]*(?:\.[0-9]+)?)',text)
 try:return str(Decimal(matches[-1].replace(',','')).normalize()) if matches else None
 except InvalidOperation:return None
