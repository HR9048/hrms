import { useEffect, useState } from 'react';
import { getTransferAccess } from '../api/transfers';

const NONE = { view: false, add: false, edit: false, delete: false };
const NO_ACCESS = { mode: 'NONE', isEmployee: false, canApply: false, policy: NONE, windows: NONE, vacancy: NONE, apply: NONE, list: NONE, rotation: NONE };

// What the SELECTED account may do on each Transfer menu, straight from the database (role_menu_permissions),
// plus its mode: EMPLOYEE (own login), MANAGEMENT (HR/Manager… with Add on Apply-Transfer) or NONE.
// Returns null while loading. The server enforces every permission again; this only shows or hides actions.
export default function useTransferAccess() {
  const [access, setAccess] = useState(null);
  useEffect(() => {
    let alive = true;
    getTransferAccess().then((a) => alive && setAccess(a)).catch(() => alive && setAccess(NO_ACCESS));
    return () => { alive = false; };
  }, []);
  return access;
}