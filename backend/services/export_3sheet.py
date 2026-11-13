import sys
import json
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

def main():
    if len(sys.argv) < 3:
        print("Usage: python export_3sheet.py <input_json_path> <output_xlsx_path>")
        sys.exit(1)

    input_json = sys.argv[1]
    output_xlsx = sys.argv[2]

    with open(input_json, 'r', encoding='utf-8') as f:
        data = json.load(f)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Hasil Pencarian 17 Kolom"
    ws.views.sheetView[0].showGridLines = True

    headers = [
        "No.",
        "运单号\nNomor Waybill",
        "库存日期\nTanggal Simpan",
        "库存部门\nOutlet Penanggungjawab",
        "库存状态\nStatus Simpan Gudang",
        "实际重量\nBerat Biaya (kg)",
        "体积\nVolume (m3)",
        "是否到付\nApakah DFOD",
        "开单日期\nWaktu Buka Waybill",
        "开单网点\nOutlet Pembuka Waybill",
        "到达日期\nWaktu Kedatangan",
        "路由下一站\nPemberhentian Lanjut",
        "始发分拨\nGateway Asal",
        "目的分拨\nGateway Tujuan",
        "目的网点\nOutlet Tujuan",
        "派件次数\nFrekuensi Kirim",
        "库存时长(小时)\nDurasi Simpan (h)",
        "是否上报问题件\nScan Paket Bermasalah"
    ]

    font_header = Font(name='Segoe UI', size=9, bold=True, color='FFFFFF')
    fill_header = PatternFill(start_color='1E293B', end_color='1E293B', fill_type='solid')
    font_data = Font(name='Segoe UI', size=9, color='0F172A')
    fill_zebra = PatternFill(start_color='F8FAFC', end_color='F8FAFC', fill_type='solid')
    border_thin = Border(
        left=Side(style='thin', color='E2E8F0'),
        right=Side(style='thin', color='E2E8F0'),
        top=Side(style='thin', color='E2E8F0'),
        bottom=Side(style='thin', color='E2E8F0')
    )
    align_center = Alignment(horizontal='center', vertical='center', wrap_text=True)
    align_left = Alignment(horizontal='left', vertical='center', wrap_text=True)
    align_right = Alignment(horizontal='right', vertical='center', wrap_text=True)

    ws.row_dimensions[1].height = 34

    for col_idx, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col_idx, value=h)
        cell.font = font_header
        cell.fill = fill_header
        cell.alignment = align_center
        cell.border = border_thin

    for row_idx, r in enumerate(data, 2):
        ws.row_dimensions[row_idx].height = 20
        is_even = (row_idx % 2 == 0)
        row_fill = fill_zebra if is_even else None

        values = [
            row_idx - 1,
            r.get('waybill', ''),
            r.get('tanggal_simpan', '') or '',
            r.get('holding_gw', '') or '',
            r.get('status_simpan', '') or '',
            float(r.get('berat', 0) or 0),
            float(r.get('volume', 0) or 0),
            r.get('is_dfod', '') or '',
            r.get('tgl_buka', '') or '',
            r.get('outlet_asal', '') or '',
            r.get('tgl_tiba', '') or '',
            r.get('next_stop', '') or '',
            r.get('gw_asal', '') or '',
            r.get('gw_tujuan', '') or '',
            r.get('outlet_tujuan', '') or '',
            int(r.get('frekuensi_kirim', 0) or 0),
            float(r.get('durasi_jam', 0) or 0),
            r.get('is_problem', '') or ''
        ]

        for col_idx, val in enumerate(values, 1):
            cell = ws.cell(row=row_idx, column=col_idx, value=val)
            cell.font = font_data
            cell.border = border_thin
            if row_fill:
                cell.fill = row_fill
            if col_idx in [1, 2, 8, 16, 17, 18]:
                cell.alignment = align_center
            elif col_idx in [6, 7]:
                cell.alignment = align_right
            else:
                cell.alignment = align_left

    # Auto-adjust column widths
    col_widths = [6, 18, 19, 20, 18, 14, 13, 13, 19, 20, 19, 20, 15, 15, 20, 14, 16, 16]
    for idx, width in enumerate(col_widths, 1):
        ws.column_dimensions[get_column_letter(idx)].width = width

    wb.save(output_xlsx)
    print("Success")

if __name__ == '__main__':
    main()
