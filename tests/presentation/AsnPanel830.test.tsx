import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AsnDataPanel } from '@presentation/components/shared/AsnDataPanel';

const H = [
  'Ship-to_Location_Identification', 'Part_Number', 'Model_Year', 'Receiving_Dock_Code', 'Delivery_Location_Code',
  'PO_Number', 'Actual_CUM_QTY', 'Actual_CUM_DespatchDate', 'Type_of_Package', 'QTY_Per_Package',
].join(',');
const csv = ['C', H, '23765,85124940,6,CEVA,CEVA,3NZ20025,14398,20261201,MAC56926,24', '23773,26456296,6,VAA,VAA,3NZ2002P,1,20261204,0000PCTN,25'].join('\n');

describe('Datos del ASN — lo del 830 se ve en la tabla', () => {
  beforeEach(() => window.localStorage.clear());

  it('Dock y Tipo paquete se llenan con el 830 (prioridad) y quedan de solo lectura', async () => {
    render(<AsnDataPanel onNotify={() => {}} />);
    await userEvent.click(screen.getByText('Datos del ASN'));
    const file = new File([csv], '830.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(csv) }); // jsdom no trae File.text()
    await userEvent.upload(screen.getByTestId('asn-830-input'), file);
    await waitFor(() => expect(screen.getByLabelText('Tipo paquete Ramos')).toHaveValue('MAC56926'));
    expect(screen.getByLabelText('Dock Ramos')).toHaveValue('CEVA');
    expect(screen.getByLabelText('Dock Ramos')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('Dock San Luis Potosí')).toHaveValue('VAA');
    // destino sin 830: sigue editable con lo capturado
    expect(screen.getByLabelText('Dock Silao')).not.toHaveAttribute('readonly');
    expect(screen.getByLabelText('Dock Silao')).toHaveValue('ANDROID');
  });
});
