#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const SVC_ADDR: &str = "127.0.0.1:19095";

#[derive(Default)]
struct SvcState {
    child: Mutex<Option<Child>>,
    stopping: Mutex<bool>,
}

#[derive(Deserialize)]
struct StartReq {
    config_json: String,
    mode: String,
}

#[derive(Serialize)]
struct ApiResp {
    ok: bool,
    connected: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn program_data_dir() -> Result<PathBuf, String> {
    let base = std::env::var("ProgramData").unwrap_or_else(|_| "C:\\ProgramData".to_string());
    let dir = PathBuf::from(base).join("ShadowVPN");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create ProgramData\\ShadowVPN: {e}"))?;
    Ok(dir)
}

fn find_sing_box() -> Result<PathBuf, String> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let p1 = dir.join("sing-box.exe");
            if p1.exists() {
                return Ok(p1);
            }
            let p2 = dir.join("sing-box-x86_64-pc-windows-msvc.exe");
            if p2.exists() {
                return Ok(p2);
            }
        }
    }
    Err("sing-box.exe not found next to service executable".to_string())
}

fn ensure_wintun(work_dir: &PathBuf) {
    let dst = work_dir.join("wintun.dll");
    if dst.exists() {
        return;
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for candidate in [dir.join("wintun.dll"), dir.join("binaries").join("wintun.dll")] {
                if candidate.exists() {
                    let _ = fs::copy(&candidate, &dst);
                    break;
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn kill_orphaned_svc_sing_box() {
    use std::ffi::c_void;

    const TH32CS_SNAPPROCESS: u32 = 0x00000002;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const PROCESS_TERMINATE: u32 = 0x0001;
    const INVALID_HANDLE: *mut c_void = (-1isize) as *mut c_void;

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut c_void;
        fn Process32FirstW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> *mut c_void;
        fn QueryFullProcessImageNameW(
            h_process: *mut c_void,
            dw_flags: u32,
            lp_exe_name: *mut u16,
            lpdw_size: *mut u32,
        ) -> i32;
        fn TerminateProcess(h_process: *mut c_void, u_exit_code: u32) -> i32;
        fn WaitForSingleObject(h_handle: *mut c_void, dw_milliseconds: u32) -> u32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    let svc_dir = match std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_string_lossy().to_lowercase())) {
        Some(d) => d,
        None => return,
    };

    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap.is_null() || snap == INVALID_HANDLE {
            return;
        }
        let mut entry: ProcessEntry32W = std::mem::zeroed();
        entry.dw_size = std::mem::size_of::<ProcessEntry32W>() as u32;
        if Process32FirstW(snap, &mut entry) != 0 {
            loop {
                let len = entry.sz_exe_file.iter().position(|&c| c == 0).unwrap_or(entry.sz_exe_file.len());
                let exe_name = String::from_utf16_lossy(&entry.sz_exe_file[..len]).to_lowercase();
                if exe_name.starts_with("sing-box") && exe_name.ends_with(".exe") {
                    let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, 0, entry.th32_process_id);
                    if !h.is_null() {
                        let mut buf = [0u16; 512];
                        let mut sz = buf.len() as u32;
                        if QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut sz) != 0 {
                            let full_path = String::from_utf16_lossy(&buf[..sz as usize]).to_lowercase();
                            if full_path.starts_with(&svc_dir) {
                                let _ = TerminateProcess(h, 1);
                                let _ = WaitForSingleObject(h, 1000);
                            }
                        }
                        let _ = CloseHandle(h);
                    }
                }
                if Process32NextW(snap, &mut entry) == 0 {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
}

#[cfg(not(target_os = "windows"))]
fn kill_orphaned_svc_sing_box() {}

fn stop_child(state: &SvcState) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    kill_orphaned_svc_sing_box();
    if let Ok(work_dir) = program_data_dir() {
        let _ = fs::remove_file(work_dir.join("config.json"));
        let _ = fs::remove_file(work_dir.join("sing-box.log"));
    }
}

fn start_sing_box(req: StartReq, state: &SvcState) -> Result<(), String> {
    stop_child(state);
    let bin = find_sing_box()?;
    let work_dir = program_data_dir()?;
    if req.mode == "tun" || req.mode == "mixed" {
        ensure_wintun(&work_dir);
    }

    let cfg_path = work_dir.join("config.json");
    fs::write(&cfg_path, req.config_json.as_bytes())
        .map_err(|e| format!("Failed to write config.json: {e}"))?;

    let mut cmd = Command::new(&bin);
    cmd.arg("run")
        .arg("-c")
        .arg(&cfg_path)
        .current_dir(&work_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch sing-box: {e}"))?;

    for _ in 0..10 {
        std::thread::sleep(Duration::from_millis(150));
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut err_text = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = stderr.read_to_string(&mut err_text);
                }
                let short_err = err_text.lines().last().unwrap_or("").trim();
                return Err(if short_err.is_empty() {
                    format!("sing-box exited early ({status})")
                } else {
                    format!("sing-box error: {short_err}")
                });
            }
            Ok(None) => {
                if TcpStream::connect_timeout(
                    &"127.0.0.1:9090".parse().unwrap(),
                    Duration::from_millis(100),
                )
                .is_ok()
                {
                    break;
                }
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("Failed to check sing-box: {e}"));
            }
        }
    }

    if let Ok(mut guard) = state.child.lock() {
        *guard = Some(child);
    }
    Ok(())
}

fn is_alive(state: &SvcState) -> bool {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(child) = guard.as_mut() {
            match child.try_wait() {
                Ok(None) => return true,
                _ => {
                    *guard = None;
                }
            }
        }
    }
    false
}

fn write_http(mut stream: TcpStream, code: u16, resp: &ApiResp) {
    let body = serde_json::to_string(resp).unwrap_or_else(|_| "{}".to_string());
    let status_text = if code == 200 { "OK" } else { "Internal Server Error" };
    let raw = format!(
        "HTTP/1.1 {code} {status_text}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(raw.as_bytes());
    let _ = stream.flush();
    let _ = stream.shutdown(std::net::Shutdown::Both);
}

fn handle_client(stream: TcpStream, state: &SvcState) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() {
        return;
    }

    let mut content_length: usize = 0;
    loop {
        let mut hdr = String::new();
        if reader.read_line(&mut hdr).is_err() || hdr.trim().is_empty() {
            break;
        }
        let lower = hdr.to_ascii_lowercase();
        if let Some(val) = lower.strip_prefix("content-length:") {
            content_length = val.trim().parse::<usize>().unwrap_or(0);
        }
    }

    let mut body = vec![0u8; content_length.min(4 * 1024 * 1024)];
    if !body.is_empty() && reader.read_exact(&mut body).is_err() {
        return;
    }
    drop(reader);

    if request_line.starts_with("GET /status") {
        let alive = is_alive(state);
        write_http(
            stream,
            200,
            &ApiResp {
                ok: true,
                connected: alive,
                error: None,
            },
        );
    } else if request_line.starts_with("POST /stop") {
        stop_child(state);
        write_http(
            stream,
            200,
            &ApiResp {
                ok: true,
                connected: false,
                error: None,
            },
        );
    } else if request_line.starts_with("POST /start") {
        match serde_json::from_slice::<StartReq>(&body) {
            Ok(req) => match start_sing_box(req, state) {
                Ok(()) => write_http(
                    stream,
                    200,
                    &ApiResp {
                        ok: true,
                        connected: true,
                        error: None,
                    },
                ),
                Err(e) => write_http(
                    stream,
                    500,
                    &ApiResp {
                        ok: false,
                        connected: false,
                        error: Some(e),
                    },
                ),
            },
            Err(e) => write_http(
                stream,
                400,
                &ApiResp {
                    ok: false,
                    connected: false,
                    error: Some(format!("Invalid JSON: {e}")),
                },
            ),
        }
    } else {
        write_http(
            stream,
            404,
            &ApiResp {
                ok: false,
                connected: false,
                error: Some("Not found".to_string()),
            },
        );
    }
}

fn run_server(state: Arc<SvcState>) {
    let listener = match TcpListener::bind(SVC_ADDR) {
        Ok(l) => l,
        Err(_) => return,
    };
    let _ = listener.set_nonblocking(true);

    loop {
        if *state.stopping.lock().unwrap_or_else(|e| e.into_inner()) {
            stop_child(&state);
            break;
        }
        match listener.accept() {
            Ok((stream, _)) => {
                let st = Arc::clone(&state);
                std::thread::spawn(move || handle_client(stream, &st));
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => {
                std::thread::sleep(Duration::from_millis(100));
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod win_scm {
    use super::*;
    use std::ffi::c_void;
    use std::sync::OnceLock;

    const SERVICE_WIN32_OWN_PROCESS: u32 = 0x00000010;
    const SERVICE_ACCEPT_STOP: u32 = 0x00000001;
    const SERVICE_ACCEPT_SHUTDOWN: u32 = 0x00000004;
    const SERVICE_CONTROL_STOP: u32 = 0x00000001;
    const SERVICE_CONTROL_SHUTDOWN: u32 = 0x00000005;
    const SERVICE_STOPPED: u32 = 0x00000001;
    const SERVICE_START_PENDING: u32 = 0x00000002;
    const SERVICE_STOP_PENDING: u32 = 0x00000003;
    const SERVICE_RUNNING: u32 = 0x00000004;

    #[repr(C)]
    struct ServiceStatus {
        dw_service_type: u32,
        dw_current_state: u32,
        dw_controls_accepted: u32,
        dw_win32_exit_code: u32,
        dw_service_specific_exit_code: u32,
        dw_check_point: u32,
        dw_wait_hint: u32,
    }

    #[repr(C)]
    struct ServiceTableEntryW {
        lp_service_name: *const u16,
        lp_service_proc: extern "system" fn(u32, *mut *mut u16),
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn StartServiceCtrlDispatcherW(lp_service_start_table: *const ServiceTableEntryW) -> i32;
        fn RegisterServiceCtrlHandlerExW(
            lp_service_name: *const u16,
            lp_handler_proc: extern "system" fn(u32, u32, *mut c_void, *mut c_void) -> u32,
            lp_context: *mut c_void,
        ) -> isize;
        fn SetServiceStatus(h_service_status: isize, lp_service_status: *const ServiceStatus) -> i32;
    }

    static GLOBAL_STATE: OnceLock<Arc<SvcState>> = OnceLock::new();
    static STATUS_HANDLE: OnceLock<isize> = OnceLock::new();

    fn set_status(state_code: u32, controls: u32) {
        if let Some(&h) = STATUS_HANDLE.get() {
            let st = ServiceStatus {
                dw_service_type: SERVICE_WIN32_OWN_PROCESS,
                dw_current_state: state_code,
                dw_controls_accepted: controls,
                dw_win32_exit_code: 0,
                dw_service_specific_exit_code: 0,
                dw_check_point: 0,
                dw_wait_hint: 0,
            };
            unsafe {
                SetServiceStatus(h, &st);
            }
        }
    }

    extern "system" fn ctrl_handler(
        dw_control: u32,
        _dw_event_type: u32,
        _lp_event_data: *mut c_void,
        _lp_context: *mut c_void,
    ) -> u32 {
        match dw_control {
            SERVICE_CONTROL_STOP | SERVICE_CONTROL_SHUTDOWN => {
                set_status(SERVICE_STOP_PENDING, 0);
                if let Some(st) = GLOBAL_STATE.get() {
                    if let Ok(mut g) = st.stopping.lock() {
                        *g = true;
                    }
                    stop_child(st);
                }
                0
            }
            _ => 0,
        }
    }

    extern "system" fn service_main(_argc: u32, _argv: *mut *mut u16) {
        let svc_name: Vec<u16> = "ShadowVpnSvc\0".encode_utf16().collect();
        let st = Arc::new(SvcState::default());
        let _ = GLOBAL_STATE.set(Arc::clone(&st));

        let handle = unsafe {
            RegisterServiceCtrlHandlerExW(svc_name.as_ptr(), ctrl_handler, core::ptr::null_mut())
        };
        if handle == 0 {
            return;
        }
        let _ = STATUS_HANDLE.set(handle);
        set_status(SERVICE_START_PENDING, 0);
        set_status(SERVICE_RUNNING, SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN);

        run_server(st);
        set_status(SERVICE_STOPPED, 0);
    }

    pub fn dispatch() -> bool {
        let svc_name: Vec<u16> = "ShadowVpnSvc\0".encode_utf16().collect();
        let table = [
            ServiceTableEntryW {
                lp_service_name: svc_name.as_ptr(),
                lp_service_proc: service_main,
            },
            ServiceTableEntryW {
                lp_service_name: core::ptr::null(),
                lp_service_proc: service_main,
            },
        ];
        unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) != 0 }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--console") {
        run_server(Arc::new(SvcState::default()));
        return;
    }

    #[cfg(target_os = "windows")]
    {
        if !win_scm::dispatch() {
            // Fallback if run manually outside SCM
            run_server(Arc::new(SvcState::default()));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        run_server(Arc::new(SvcState::default()));
    }
}
