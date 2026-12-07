/** What the scheduler needs from an HR system. A real adapter implements this and nothing else changes. */
export interface HrEmployee {
  empNo: string; name: string; title: string; crew: string | null;
  hiredDate: string | null; resignedDate: string | null; source: string;
}
export interface HrProvider { fetchEmployees(): Promise<HrEmployee[]> }
