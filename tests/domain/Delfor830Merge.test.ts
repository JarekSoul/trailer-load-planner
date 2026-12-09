import { describe, expect, it } from 'vitest';
import { applyCumUpdates, mergeDelfor830, parseDelfor830, parseDeljitCum } from '@domain/shipping/Delfor830';

const H830 =
  'Issue Date,Message_Name,Message_Number,Message_Purpose_Code,Horizon_Start_Date,Horizon_End_Date,General_Information,Material_Issuer_Code,Material_Issuer_Name,Supplier_DUNS_Nbr,Supplier_Name,Order_By_Plant_Code,Order_By_Plant_Name,Ship-to_Location_Identification,Ship-to_Location_Plant_Name,Ship-from_Location_Identification,Ship-from_Location_Plant_Name,Part_Number,Model_Year,Item_Description,Receiving_Dock_Code,Delivery_Location_Code,Item_Level_General_Information,PO_Number,Previous_CUM_QTY,Previous_CUM_StartDate,Previous_CUM_EndDate,Actual_CUM_QTY,Actual_CUM_StartDate,Actual_CUM_DespatchDate,Fabrication_Authorization_Qty,Fabrication_Authorization_StartDate,Fabrication_Authorization_EndDate,Material_Authorisation_Qty,Material_Authorisation_StartDate,Material_Authorisation_EndDate,Type_of_Package,QTY_Per_Package,KANBAN_Number,Forecast Date,Forecast Status,Forecast QTY';
const ROW830 =
  '20261206,PS,50,Replace,20261206,20270911,,88835,,951586153,LIZHONG,,,22010,,,,42912320,6,,70XVAA,DEFAULT,,43R2000L,576,20251228,20261205,576,20251228,20261112,576,20251228,20261220,594,20251228,20270103,AHB59703,18,,20261228,Planning,18';
const text830 = `DELFOR,Delivery Schedule Message\n${H830}\n${ROW830}\n`;

const DELJIT =
  'DELJIT,x\nShip_To_Identification,Part_Number,CUM_Shipped_QTY,CUM_End_Date\n22010,42912320,630,20261208\n';

describe('830 después del EDI diario', () => {
  it('conserva el tipo de paquete aunque el DELJIT ya haya traído un acumulado más nuevo', () => {
    // 1) el EDI diario llega primero y deja un renglón sin PO/paquete/dock
    const afterDeljit = applyCumUpdates([], parseDeljitCum(DELJIT));
    // 2) luego se sube el 830 (su acumulado es de una fecha anterior)
    const merged = mergeDelfor830(afterDeljit, parseDelfor830(text830));
    const e = merged.find((x) => x.plant === '22010' && x.partCode === '42912320')!;
    expect(e.typeOfPackage).toBe('AHB59703');
    expect(e.poNumber).toBe('43R2000L');
    expect(e.receivingDock).toBe('70XVAA');
    // el acumulado más nuevo del EDI diario se respeta
    expect(e.cumQty).toBe(630);
    expect(e.cumDate).toBe('2026-12-08');
  });
});
