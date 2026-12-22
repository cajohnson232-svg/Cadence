"""Fill the blank onboarding workbook (public/cadence-onboarding-workbook.xlsx) as a small made-up program would, for
e2e/onboarding.cjs (21 Dec 2026). Usage: python3 make-onboarding.py <out.xlsx>. The formulas are left for a spreadsheet
program to work out; the test recalculates them with LibreOffice, as Excel would when the program saves the file."""
import sys
from datetime import date, time
from openpyxl import load_workbook

wb = load_workbook("public/cadence-onboarding-workbook.xlsx")
F = 6  # first input row


def put(sheet, rows, first=F):
    ws = wb[sheet]
    for i, row in enumerate(rows):
        for j, v in enumerate(row, 1):
            if v is not None:
                ws.cell(first + i, j, v)


pg = wb["Program"]
pg["B6"], pg["B7"], pg["B9"], pg["B13"] = "Riverbend Health", "Riverbend EM Residents", "America/Chicago", "N"

put("Institutions", [["Riverbend General", "RBG", "America/Chicago", "1 River Rd", "Adult, Peds"],
                     ["Lakeside Children's", "LCH", "America/Chicago", None, "Peds"]])
put("Shift Categories", [["Day", 0, "N"], ["Evening", 1, "N"], ["Night", 2, "Y"], ["Mid", 1, "N", "Evening"]])
ro = wb["Roles"]
for r in range(F, F + 6):          # clear the filled-in PGY rows and the periodic row
    for c in range(1, 9):
        ro.cell(r, c).value = None
put("Roles", [["PGY-1 ED", 1, "Shifts", 16, 18, "Riverbend General", None, "No night shift the day before vacation"],
              ["PGY-2 ED", 2, "Shifts", 15, 17, "RBG 75%, LCH 25%", None, None],
              ["PGY-3 ED", 3, "Hours", 140, 160, None, None, None],
              ["Off service", 1, "Shifts", 0, 0, None, "None (off service)", None]])
put("Shifts", [
    ["RBG Day", "Riverbend General", "Adult", "Day", time(7, 0), 9, None, None, None, None, None, None, None, None, None, None, None, None, 1, 1],
    ["RBG Evening", "Riverbend General", None, "Evening", time(15, 0), 9, None, None, None, None, None, None, None, None, None, None, None, None, 1, 2],
    ["RBG Night", "Riverbend General", None, "Night", time(23, 0), 8, None, None, None, None, None, None, None, None, None, None, None, None, 1, 1],
    ["LCH Mid", "Lakeside Children's", "Peds", "Mid", time(13, 0), 10, None, None, None, None, None, None, "N", "N", None, None, None, None, 1, 1],
    ["Conference", "Riverbend General", None, "Day", time(8, 0), 4, None, "N", "N", None, "N", "N", "N", "N", "N", "N", "Y", None, 0, 30],
])
ww = wb["Who Works Which Shift"]            # columns C.. follow the Roles tab: PGY-1 ED, PGY-2 ED, PGY-3 ED, Off service
ww["C9"] = "N"                              # PGY-1 cannot work LCH Mid
ww["E8"] = 1                                # at least one PGY-3 on RBG Night
for r in range(F, F + 5):
    ww.cell(r, 6).value = "N"               # off service: nothing
put("Intervals", [["Block 1", date(2027, 7, 5), date(2027, 8, 1), None, "Y", date(2027, 6, 1)],
                  ["Block 2", date(2027, 8, 2), date(2027, 8, 29), None, "Y", None]])
people = [["Ava", "Stone", "ava.stone@riverbend.org", "555-0101", 2030, "PGY-1 ED"],
          ["Ben", "Ortiz", "ben.ortiz@riverbend.org", None, 2030, "PGY-1 ED"],
          ["Cara", "Lin", "cara.lin@riverbend.org", None, 2030, "PGY-1 ED"],
          ["Dev", "Patel", "dev.patel@riverbend.org", None, 2029, "PGY-2 ED"],
          ["Eli", "Moss", "eli.moss@riverbend.org", None, 2029, "PGY-2 ED"],
          ["Fay", "Ng", "fay.ng@riverbend.org", None, 2028, "PGY-3 ED"],
          ["Gus", "Hale", "gus.hale@riverbend.org", None, 2028, "PGY-3 ED"],
          ["Hana", "Cole", "hana.cole@riverbend.org", None, None, None, "Y"],
          ["", "", "not-an-email", None, None, None]]
put("Participants", people)
put("Interval Assignments", [["Ava Stone", "Block 2", "Off service"], ["Dev Patel", "Block 1", "PGY-2 ED", "Riverbend General"]])
put("Periodic Availability", [["Hana Cole", "Recurring", None, None, "Every Saturday and Sunday", 0, 4, None, "Weekend moonlighter"]])
put("Time Off", [["Ben Ortiz", date(2027, 7, 12), date(2027, 7, 18), "Vacation", "Beach week"]])
ru = wb["Rules"]
for r in range(F, F + 13):
    label = ru.cell(r, 1).value or ""
    if label.startswith("Max clinical hours"):
        ru.cell(r, 5).value, ru.cell(r, 6).value = "Change", 64
    if "single night run" in label.lower() or label.lower().startswith("one run of nights"):
        ru.cell(r, 5).value = "Remove"
# part 2: the first input row is two below its header (row 19 header + example, inputs from 22)
hdr = next(r for r in range(1, 60) if (ru.cell(r, 1).value or "").startswith("Applies to"))
ru.cell(hdr + 1, 1).value, ru.cell(hdr + 1, 3).value, ru.cell(hdr + 1, 5).value = "Whole group", "Hard", "At least 2 nights in a row"
ru.cell(hdr + 2, 1).value, ru.cell(hdr + 2, 2).value, ru.cell(hdr + 2, 3).value, ru.cell(hdr + 2, 4).value, ru.cell(hdr + 2, 5).value = \
    "Role", "PGY-3 ED", "Soft", 2, "No more than 4 nights in a row"
wb.save(sys.argv[1])
print("labels in Rules part 1:", [ru.cell(r, 1).value for r in range(F, F + 13)])
