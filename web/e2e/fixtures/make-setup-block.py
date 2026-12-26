"""Fills in the blank Cadence Setup File and Bulk Upload Block Schedule (web/public) for the tests.
usage: python make-setup-block.py OUT_DIR [interval-name-prefix]"""
import sys, os
from openpyxl import load_workbook
here = os.path.dirname(os.path.abspath(__file__))
pub = os.path.join(here, "..", "..", "public")
out = sys.argv[1]
os.makedirs(out, exist_ok=True)

wb = load_workbook(os.path.join(pub, "cadence-setup-file.xlsx"))
ws = wb["Institution(s)"]
for top, (name, code, tz, addr) in zip((1, 8), [("Riverside General", "RSG", "Central", "1 River Rd"), ("Hillcrest Children's", "HCC", "America/Chicago", "")]):
    ws.cell(top + 1, 2, name); ws.cell(top + 2, 2, code); ws.cell(top + 3, 2, tz); ws.cell(top + 4, 2, addr or None)
ws = wb["Shift Categories"]
for i, row in enumerate([(0, "Day", "N", "Days"), (1, "Evening", "N", None), (2, "Night", "Y", "Nights")], start=2):
    for c, v in enumerate(row, start=1): ws.cell(i, c, v)
ws = wb["Shift(s)"]
shifts = [
    ("RSG Day", "RSG", "Main", "Day", "0700-1500", None, "Daily", "N", "Y", "N", 1, 1),
    ("RSG Eve", "RSG", "Main", "Evening", "1500-2300", 8, "M/T/W/Th/F", "N", "Y", "N", 1, 2),
    ("RSG Night", "RSG", None, "Night", "2300-0700", None, "Daily", "N", "Y", "N", 1, 1),
    ("HCC Day", "HCC", None, "Day", "08:00-18:00", None, "Sa/Su", "N", "Y", "N", 0, 1),
]
for i, row in enumerate(shifts, start=2):
    for c, v in enumerate(row, start=1): ws.cell(i, c, v)
ws = wb["Role(s)"]
roles = [
    ("Junior", 1, "16-18 shifts", "RSG", "No more than 4 nights in a row", "RSG Day, RSG Eve", None),
    ("Senior", 2, "15", "RSG 75%, HCC 25%", None, "all", "HCC Day"),
    ("Peds Rotator", 3, "120 hours", "HCC", None, "HCC Day", None),
]
for i, row in enumerate(roles, start=2):
    for c, v in enumerate(row, start=1): ws.cell(i, c, v)
ws = wb["Participant(s)"]
people = [("Ana", "Lopez", "ana.lopez@riverside.test", "7135550101", 2027, "N"), ("Ben", "Ortiz", "ben.ortiz@riverside.test", None, 2028, "N"),
          ("Cara", "Nguyen", "cara.nguyen@riverside.test", None, 2027, "N"), ("Dev", "Patel", "dev.patel@riverside.test", None, None, "Y")]
for i, row in enumerate(people, start=2):
    for c, v in enumerate(row, start=1): ws.cell(i, c, v)
wb.save(os.path.join(out, "setup-filled.xlsx"))

wb = load_workbook(os.path.join(pub, "cadence-block-schedule.xlsx"))
ws = wb["Block Schedule"]
for c in range(2, 15): ws.cell(1, c, None)
for r in range(3, 21):
    for c in range(2, 15): ws.cell(r, c, None)
ws.cell(1, 2, "R1 (07/05/27-08/01/27)"); ws.cell(1, 3, "R2 (08/02/27-08/29/27)")
grid = [("Lopez, Ana", "Junior", "Senior"), ("Ben Ortiz", "Senior", "Peds Rotator"), ("Nguyen, Cara", None, "Junior"), ("Zed Unknown", "Junior", None)]
for i, row in enumerate(grid, start=3):
    for c, v in enumerate(row, start=1): ws.cell(i, c, v)
ws = wb["Vacation(s)"]
ws.cell(1, 2, "Lopez, Ana"); ws.cell(2, 2, "07/12/27-07/18/27"); ws.cell(3, 2, "8/9-8/15")
ws.cell(1, 5, "Ben Ortiz"); ws.cell(2, 5, "08/16/27-08/22/27")
wb.save(os.path.join(out, "block-filled.xlsx"))
print("ok")
