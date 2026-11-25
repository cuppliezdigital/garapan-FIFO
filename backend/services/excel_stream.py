import sys
import os
import zipfile
import xml.etree.cElementTree as ET

# Ensure UTF-8 output
if sys.stdout.encoding != 'utf-8':
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

NEEDED_COLS = {
    'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J',
    'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T',
    'U', 'W', 'X', 'AA'
}

def clean_val(v):
    if not v:
        return ''
    return v.replace('\t', ' ').replace('\r', ' ').replace('\n', ' ')

def main():
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: python excel_stream.py <xlsx_path> [filter_gw] [batch_time]\n")
        sys.exit(1)

    xlsx_path = sys.argv[1]
    filter_gw = sys.argv[2].strip() if len(sys.argv) > 2 else "ALL"
    batch_time = sys.argv[3].strip() if len(sys.argv) > 3 else ""

    if not os.path.exists(xlsx_path):
        sys.stderr.write(f"File not found: {xlsx_path}\n")
        sys.exit(1)

    allowed_gws = None
    if filter_gw and filter_gw.upper() != 'ALL':
        allowed_gws = set(x.strip().upper() for x in filter_gw.split(',') if x.strip())

    try:
        with zipfile.ZipFile(xlsx_path) as z:
            # 1. Read sharedStrings.xml (optimized with end-event only)
            shared_strings = []
            if 'xl/sharedStrings.xml' in z.namelist():
                with z.open('xl/sharedStrings.xml') as s:
                    context = ET.iterparse(s, events=('end',))
                    for event, elem in context:
                        if elem.tag.endswith('si'):
                            shared_strings.append(''.join(elem.itertext()))
                            elem.clear()

            # 2. Find ALL worksheets (handles multi-sheet workbooks when rows > 1,000,000, e.g. Sheet 1 & Sheet 2)
            raw_sheets = []
            if 'xl/workbook.xml' in z.namelist() and 'xl/_rels/workbook.xml.rels' in z.namelist():
                try:
                    wb = ET.fromstring(z.read('xl/workbook.xml'))
                    rels = ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
                    rel_map = {r.attrib.get('Id'): r.attrib.get('Target') for r in rels}
                    sheets = wb.findall('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}sheets/{http://schemas.openxmlformats.org/spreadsheetml/2006/main}sheet')
                    # Cek apakah ada sheet yang secara khusus bernama 'Raw Data' / '数据源' (seperti file Feishu resmi)
                    has_raw_named = any(
                        ('raw data' in s.attrib.get('name', '').lower() or '数据源' in s.attrib.get('name', ''))
                        for s in sheets
                    )

                    for s in sheets:
                        sname = s.attrib.get('name', '')
                        rId = s.attrib.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')
                        target = rel_map.get(rId, '')
                        full_target = 'xl/' + target if not target.startswith('xl/') else target
                        if full_target in z.namelist():
                            if has_raw_named:
                                # Jika ada sheet 'Raw Data' / '数据源', HANYA baca sheet tersebut!
                                # Abaikan seluruh sheet referensi/struktur seperti '干线架构', '网点资料查询', '支线网点架构', dll.
                                if 'raw data' in sname.lower() or '数据源' in sname:
                                    raw_sheets.append((sname, full_target))
                            else:
                                # Jika tidak ada nama 'raw data', ambil sheet data utama dan abaikan sheet pembantu/summary
                                if len(sheets) == 1 or not any(x in sname.lower() for x in ['架构', '查询', '资料', 'summary', 'pivot', 'panduan', 'cover']):
                                    raw_sheets.append((sname, full_target))
                except Exception as ex:
                    sys.stderr.write(f"Warning parsing workbook.xml: {ex}\n")

            # Fallback if no matching sheet names in workbook.xml
            if not raw_sheets:
                for name in sorted(z.namelist()):
                    if name.startswith('xl/worksheets/sheet') and name.endswith('.xml'):
                        raw_sheets.append((name, name))

            if not raw_sheets:
                sys.stderr.write("No raw data worksheet found in xlsx\n")
                sys.exit(1)

            emitted_count = 0
            out_buf = []

            for sheet_name, sheet_path in raw_sheets:
                sys.stderr.write(f"Reading sheet: {sheet_name}\n")
                sys.stderr.flush()
                with z.open(sheet_path) as s:
                    context = ET.iterparse(s, events=('end',))
                    row_idx = 0
                    for event, elem in context:
                        if elem.tag.endswith('row'):
                            row_idx += 1
                            if row_idx == 1:
                                elem.clear()
                                continue

                            cell_map = {}
                            for c in elem:
                                ref = c.get('r')
                                if not ref:
                                    continue
                                # Fast column extraction: 1 letter or 2 letters
                                col = ref[:1] if (len(ref) > 1 and ref[1].isdigit()) else ref[:2]
                                if col not in NEEDED_COLS:
                                    continue

                                t = c.get('t')
                                val = ''
                                for child in c:
                                    if child.tag.endswith('v'):
                                        val = child.text or ''
                                        break

                                if t == 's' and val.isdigit():
                                    idx = int(val)
                                    val = shared_strings[idx] if idx < len(shared_strings) else ''
                                cell_map[col] = val

                            elem.clear()

                            waybill = cell_map.get('A', '').strip()
                            if not waybill:
                                continue

                            holding_gw = clean_val(cell_map.get('C', '').strip())
                            if allowed_gws and (holding_gw.upper() not in allowed_gws):
                                continue

                            berat_str = cell_map.get('E', '0')
                            vol_str = cell_map.get('F', '0')
                            durasi_str = cell_map.get('P', '0')
                            freq_str = cell_map.get('O', '0')

                            try:
                                berat = float(berat_str)
                            except Exception:
                                berat = 0.0

                            try:
                                vol = float(vol_str)
                            except Exception:
                                vol = 0.0

                            try:
                                durasi = float(durasi_str)
                            except Exception:
                                durasi = 0.0

                            try:
                                freq = int(float(freq_str))
                            except Exception:
                                freq = 0

                            # TSV format with 25 fields
                            line = (
                                f"{waybill}\t"
                                f"{clean_val(cell_map.get('B', ''))}\t"
                                f"{holding_gw}\t"
                                f"{clean_val(cell_map.get('D', ''))}\t"
                                f"{berat}\t"
                                f"{vol}\t"
                                f"{clean_val(cell_map.get('G', ''))}\t"
                                f"{clean_val(cell_map.get('H', ''))}\t"
                                f"{clean_val(cell_map.get('I', ''))}\t"
                                f"{clean_val(cell_map.get('J', ''))}\t"
                                f"{clean_val(cell_map.get('K', ''))}\t"
                                f"{clean_val(cell_map.get('L', ''))}\t"
                                f"{clean_val(cell_map.get('M', ''))}\t"
                                f"{clean_val(cell_map.get('N', ''))}\t"
                                f"{freq}\t"
                                f"{durasi}\t"
                                f"{clean_val(cell_map.get('S', ''))}\t"
                                f"{clean_val(cell_map.get('Q', ''))}\t"
                                f"{clean_val(cell_map.get('R', ''))}\t"
                                f"{clean_val(cell_map.get('T', ''))}\t"
                                f"{clean_val(cell_map.get('U', ''))}\t"
                                f"{clean_val(cell_map.get('W', ''))}\t"
                                f"{clean_val(cell_map.get('X', ''))}\t"
                                f"{clean_val(cell_map.get('AA', ''))}\t"
                                f"{batch_time}\n"
                            )

                            out_buf.append(line)
                            emitted_count += 1
                            if len(out_buf) >= 10000:
                                sys.stdout.write(''.join(out_buf))
                                sys.stdout.flush()
                                out_buf = []

                            if emitted_count % 50000 == 0:
                                sys.stderr.write(f"PROGRESS:{emitted_count}\n")
                                sys.stderr.flush()

            if out_buf:
                sys.stdout.write(''.join(out_buf))
                sys.stdout.flush()

    except Exception as e:
        sys.stderr.write(f"Error parsing xlsx: {str(e)}\n")
        sys.exit(1)

if __name__ == '__main__':
    main()
