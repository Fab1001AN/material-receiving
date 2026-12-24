/** Every project number starts with TM: "1020", "tm1020" and "TM-1020" all become "TM 1020". Dispatch Check uses the same rule. */
export const projectNumber = v => { const n = String(v ?? '').replace(/\s+/g, ' ').trim().replace(/^tm(?=[\s\-_\d]|$)[\s\-_]*/i, ''); return n ? 'TM ' + n : null; };
