use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, RunEvent, State, WindowEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Default)]
struct VpnCoreState {
    child: Mutex<Option<Child>>,
    connected: Mutex<bool>,
    using_service: Mutex<bool>,
    mode: Mutex<String>,
}

#[derive(serde::Deserialize)]
struct SvcApiResp {
    ok: bool,
    connected: bool,
    error: Option<String>,
}

fn svc_request(method: &str, path: &str, json_body: Option<&str>) -> Result<SvcApiResp, String> {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpStream;

    let mut stream = TcpStream::connect_timeout(
        &"127.0.0.1:19095".parse().unwrap(),
        Duration::from_millis(300),
    )
    .map_err(|e| format!("Service unavailable: {e}"))?;

    let timeout_secs = if path == "/start" { 15 } else { 3 };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(timeout_secs)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

    let body = json_body.unwrap_or("");
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:19095\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Service write error: {e}"))?;
    let _ = stream.flush();

    let mut reader = BufReader::new(stream);
    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        let n = reader
            .read_line(&mut line)
            .map_err(|e| format!("Service read error: {e}"))?;
        if n == 0 || line.trim().is_empty() {
            break;
        }
        let lower = line.to_ascii_lowercase();
        if let Some(val) = lower.strip_prefix("content-length:") {
            content_length = val.trim().parse::<usize>().unwrap_or(0);
        }
    }

    let body_str = if content_length > 0 {
        let mut buf = vec![0u8; content_length.min(1024 * 1024)];
        reader
            .read_exact(&mut buf)
            .map_err(|e| format!("Service read error: {e}"))?;
        String::from_utf8_lossy(&buf).into_owned()
    } else {
        let mut rest = String::new();
        reader
            .read_to_string(&mut rest)
            .map_err(|e| format!("Service read error: {e}"))?;
        rest
    };

    serde_json::from_str::<SvcApiResp>(body_str.trim())
        .map_err(|e| format!("Invalid service response: {e}"))
}

#[derive(Serialize)]
struct CoreStatus {
    connected: bool,
    mode: String,
    core_engine: &'static str,
}

fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.next();
            while let Some(&nc) = chars.peek() {
                chars.next();
                if nc.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn runtime_dir() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("shadow-vpn");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create temp dir: {e}"))?;
    Ok(dir)
}

fn find_sing_box_binary() -> Result<PathBuf, String> {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let bundled = exe_dir.join("sing-box.exe");
            if bundled.exists() {
                return Ok(bundled);
            }
            let bundled_triple = exe_dir.join("sing-box-x86_64-pc-windows-msvc.exe");
            if bundled_triple.exists() {
                return Ok(bundled_triple);
            }
            let dev_bin = exe_dir
                .join("binaries")
                .join("sing-box-x86_64-pc-windows-msvc.exe");
            if dev_bin.exists() {
                return Ok(dev_bin);
            }
        }
    }

    let manifest_bin = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join("sing-box-x86_64-pc-windows-msvc.exe");
    if manifest_bin.exists() {
        return Ok(manifest_bin);
    }

    Err("sing-box.exe not found in binaries/".to_string())
}

fn ensure_wintun_in_dir(work_dir: &PathBuf) {
    let dst = work_dir.join("wintun.dll");
    if dst.exists() {
        return;
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            candidates.push(exe_dir.join("wintun.dll"));
            candidates.push(exe_dir.join("binaries").join("wintun.dll"));
        }
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join("wintun.dll"),
    );

    for src in candidates {
        if src.exists() {
            let _ = fs::copy(&src, &dst);
            break;
        }
    }
}

#[cfg(target_os = "windows")]
#[link(name = "wininet")]
extern "system" {
    fn InternetSetOptionW(
        h_internet: *mut core::ffi::c_void,
        dw_option: u32,
        lp_buffer: *mut core::ffi::c_void,
        dw_buffer_length: u32,
    ) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "user32")]
extern "system" {
    fn SendMessageTimeoutW(
        h_wnd: *mut core::ffi::c_void,
        msg: u32,
        w_param: usize,
        l_param: *const u16,
        fu_flags: u32,
        u_timeout: u32,
        lpdw_result: *mut usize,
    ) -> isize;
}

#[cfg(target_os = "windows")]
#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> *mut core::ffi::c_void;
    fn CloseHandle(h_object: *mut core::ffi::c_void) -> i32;
}

#[cfg(target_os = "windows")]
#[link(name = "advapi32")]
extern "system" {
    fn OpenProcessToken(
        process_handle: *mut core::ffi::c_void,
        desired_access: u32,
        token_handle: *mut *mut core::ffi::c_void,
    ) -> i32;
    fn GetTokenInformation(
        token_handle: *mut core::ffi::c_void,
        token_information_class: u32,
        token_information: *mut core::ffi::c_void,
        token_information_length: u32,
        return_length: *mut u32,
    ) -> i32;
}

#[cfg(target_os = "windows")]
fn is_process_elevated() -> bool {
    const TOKEN_QUERY: u32 = 0x0008;
    const TOKEN_ELEVATION_CLASS: u32 = 20;
    let mut token: *mut core::ffi::c_void = core::ptr::null_mut();
    unsafe {
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 || token.is_null() {
            return false;
        }
        let mut elevation: u32 = 0;
        let mut ret_len: u32 = 0;
        let ok = GetTokenInformation(
            token,
            TOKEN_ELEVATION_CLASS,
            (&mut elevation as *mut u32) as *mut core::ffi::c_void,
            core::mem::size_of::<u32>() as u32,
            &mut ret_len,
        );
        CloseHandle(token);
        ok != 0 && elevation != 0
    }
}

#[cfg(not(target_os = "windows"))]
fn is_process_elevated() -> bool {
    false
}

fn strip_tun_inbound_from_config(config_json: &str) -> String {
    if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(config_json) {
        if let Some(inbounds) = val.get_mut("inbounds").and_then(|v| v.as_array_mut()) {
            inbounds.retain(|ib| ib.get("type").and_then(|t| t.as_str()) != Some("tun"));
        }
        if let Ok(s) = serde_json::to_string_pretty(&val) {
            return s;
        }
    }
    config_json.to_string()
}

#[tauri::command]
fn vpn_resolve_mode(work_mode: String) -> String {
    let can_tun = svc_request("GET", "/status", None).is_ok() || is_process_elevated();
    match work_mode.as_str() {
        "tun" => "tun".to_string(),
        "proxy" => "proxy".to_string(),
        "mixed" => {
            if can_tun {
                "mixed".to_string()
            } else {
                "proxy".to_string()
            }
        }
        _ => {
            if can_tun {
                "tun".to_string()
            } else {
                "proxy".to_string()
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn set_windows_proxy(enable: bool, server: Option<&str>) -> Result<(), String> {
    use winreg::enums::*;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu
        .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings")
        .map_err(|e| format!("Registry error: {e}"))?;

    key.set_value("ProxyEnable", &(if enable { 1u32 } else { 0u32 }))
        .map_err(|e| format!("Failed to set ProxyEnable: {e}"))?;

    if enable {
        if let Some(srv) = server {
            key.set_value("ProxyServer", &srv)
                .map_err(|e| format!("Failed to set ProxyServer: {e}"))?;
        }
        let bypass = "localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;172.28.*;172.29.*;172.30.*;172.31.*;192.168.*;<local>";
        let _ = key.set_value("ProxyOverride", &bypass);
        let _ = key.delete_value("AutoConfigURL");
    } else {
        // Clear stale loopback ProxyServer (e.g. 127.0.0.1:10809 from other VPNs) and local PAC
        if let Ok(existing) = key.get_value::<String, _>("ProxyServer") {
            let trimmed = existing.trim();
            if trimmed.starts_with("127.0.0.1:") || trimmed.contains("=127.0.0.1:") {
                let _ = key.delete_value("ProxyServer");
            }
        }
        if let Ok(pac) = key.get_value::<String, _>("AutoConfigURL") {
            if pac.contains("127.0.0.1") || pac.contains("localhost") {
                let _ = key.delete_value("AutoConfigURL");
            }
        }
    }

    // Notify Windows and running apps (like Telegram Desktop / Qt) immediately
    const INTERNET_OPTION_REFRESH: u32 = 37;
    const INTERNET_OPTION_SETTINGS_CHANGED: u32 = 39;
    const HWND_BROADCAST: *mut core::ffi::c_void = 0xffffusize as *mut core::ffi::c_void;
    const WM_SETTINGCHANGE: u32 = 0x001A;
    const SMTO_ABORTIFHUNG: u32 = 0x0002;
    let wide_param: Vec<u16> = "Internet Settings\0".encode_utf16().collect();
    let mut res: usize = 0;
    unsafe {
        InternetSetOptionW(core::ptr::null_mut(), INTERNET_OPTION_SETTINGS_CHANGED, core::ptr::null_mut(), 0);
        InternetSetOptionW(core::ptr::null_mut(), INTERNET_OPTION_REFRESH, core::ptr::null_mut(), 0);
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            wide_param.as_ptr(),
            SMTO_ABORTIFHUNG,
            1000,
            &mut res,
        );
    }

    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn set_windows_proxy(_enable: bool, _server: Option<&str>) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "windows")]
#[derive(Serialize)]
struct PortBusyInfo {
    port: u16,
    pid: u32,
    #[serde(rename = "processPath")]
    process_path: String,
    #[serde(rename = "processName")]
    process_name: String,
}

#[cfg(target_os = "windows")]
fn find_pid_on_tcp_port(port: u16) -> Option<u32> {
    use std::ffi::c_void;

    const AF_INET: u32 = 2;
    const TCP_TABLE_OWNER_PID_LISTENER: u32 = 3;
    const ERROR_INSUFFICIENT_BUFFER: u32 = 122;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct MibTcpRowOwnerPid {
        dw_state: u32,
        dw_local_addr: u32,
        dw_local_port: u32,
        dw_remote_addr: u32,
        dw_remote_port: u32,
        dw_owning_pid: u32,
    }

    #[link(name = "iphlpapi")]
    extern "system" {
        fn GetExtendedTcpTable(
            p_tcp_table: *mut c_void,
            pdw_size: *mut u32,
            b_order: i32,
            ul_af: u32,
            table_class: u32,
            reserved: u32,
        ) -> u32;
    }

    let mut size: u32 = 0;
    unsafe {
        let rc = GetExtendedTcpTable(
            core::ptr::null_mut(),
            &mut size,
            0,
            AF_INET,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if rc != ERROR_INSUFFICIENT_BUFFER || size == 0 {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        let rc2 = GetExtendedTcpTable(
            buf.as_mut_ptr() as *mut c_void,
            &mut size,
            0,
            AF_INET,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if rc2 != 0 || buf.len() < 4 {
            return None;
        }
        let num_entries = u32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
        let row_size = core::mem::size_of::<MibTcpRowOwnerPid>();
        let rows_ptr = buf.as_ptr().add(4) as *const MibTcpRowOwnerPid;
        for i in 0..num_entries {
            if 4 + (i + 1) * row_size > buf.len() {
                break;
            }
            let row = *rows_ptr.add(i);
            let local_port = u16::from_be((row.dw_local_port & 0xffff) as u16);
            if local_port == port && row.dw_owning_pid != 0 {
                return Some(row.dw_owning_pid);
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn get_process_path_by_pid(pid: u32) -> String {
    use std::ffi::c_void;

    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> *mut c_void;
        fn QueryFullProcessImageNameW(
            h_process: *mut c_void,
            dw_flags: u32,
            lp_exe_name: *mut u16,
            lpdw_size: *mut u32,
        ) -> i32;
    }

    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 512];
        let mut sz = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut sz);
        CloseHandle(h);
        if ok != 0 {
            String::from_utf16_lossy(&buf[..sz as usize])
        } else {
            String::new()
        }
    }
}

#[cfg(target_os = "windows")]
fn extract_required_ports(config_json: &str, proxy_port: Option<u16>) -> Vec<u16> {
    let mut ports = Vec::new();
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(config_json) {
        if let Some(inbounds) = val.get("inbounds").and_then(|v| v.as_array()) {
            for ib in inbounds {
                if let Some(p) = ib.get("listen_port").and_then(|v| v.as_u64()) {
                    if p > 0 && p <= 65535 && !ports.contains(&(p as u16)) {
                        ports.push(p as u16);
                    }
                }
            }
        }
        if let Some(ctrl) = val
            .pointer("/experimental/clash_api/external_controller")
            .and_then(|v| v.as_str())
        {
            if let Some(port_str) = ctrl.rsplit(':').next() {
                if let Ok(p) = port_str.parse::<u16>() {
                    if p > 0 && !ports.contains(&p) {
                        ports.push(p);
                    }
                }
            }
        }
    }
    if ports.is_empty() {
        ports.push(proxy_port.unwrap_or(10808));
        ports.push(9090);
    }
    ports
}

#[cfg(target_os = "windows")]
fn check_ports_before_start(config_json: &str, proxy_port: Option<u16>) -> Result<(), String> {
    for port in extract_required_ports(config_json, proxy_port) {
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_err() {
            let pid = find_pid_on_tcp_port(port).unwrap_or(0);
            let process_path = if pid != 0 { get_process_path_by_pid(pid) } else { String::new() };
            let process_name = std::path::Path::new(&process_path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| {
                    if pid != 0 {
                        format!("PID {pid}")
                    } else {
                        "Unknown process".to_string()
                    }
                });
            let info = PortBusyInfo {
                port,
                pid,
                process_path: if process_path.is_empty() { process_name.clone() } else { process_path },
                process_name,
            };
            let json = serde_json::to_string(&info).unwrap_or_else(|_| "{}".to_string());
            return Err(format!("PORT_BUSY:{json}"));
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn run_elevated_taskkill(pid: u32) -> bool {
    use std::ffi::c_void;

    const SEE_MASK_NOCLOSEPROCESS: u32 = 0x00000040;
    const SW_HIDE: i32 = 0;

    #[repr(C)]
    struct ShellExecuteInfoW {
        cb_size: u32,
        f_mask: u32,
        hwnd: *mut c_void,
        lp_verb: *const u16,
        lp_file: *const u16,
        lp_parameters: *const u16,
        lp_directory: *const u16,
        n_show: i32,
        h_inst_app: *mut c_void,
        lp_id_list: *mut c_void,
        lp_class: *const u16,
        hkey_class: *mut c_void,
        dw_hot_key: u32,
        h_icon_or_monitor: *mut c_void,
        h_process: *mut c_void,
    }

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteExW(p_exec_info: *mut ShellExecuteInfoW) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn WaitForSingleObject(h_handle: *mut c_void, dw_milliseconds: u32) -> u32;
    }

    let verb: Vec<u16> = "runas\0".encode_utf16().collect();
    let file: Vec<u16> = "taskkill.exe\0".encode_utf16().collect();
    let params: Vec<u16> = format!("/F /T /PID {pid}\0").encode_utf16().collect();

    let mut sei: ShellExecuteInfoW = unsafe { std::mem::zeroed() };
    sei.cb_size = std::mem::size_of::<ShellExecuteInfoW>() as u32;
    sei.f_mask = SEE_MASK_NOCLOSEPROCESS;
    sei.lp_verb = verb.as_ptr();
    sei.lp_file = file.as_ptr();
    sei.lp_parameters = params.as_ptr();
    sei.n_show = SW_HIDE;

    unsafe {
        if ShellExecuteExW(&mut sei) == 0 {
            return false;
        }
        if !sei.h_process.is_null() {
            let _ = WaitForSingleObject(sei.h_process, 5000);
            let _ = CloseHandle(sei.h_process);
        }
    }
    true
}

#[tauri::command]
fn vpn_kill_process(pid: u32, port: Option<u16>, expected_path: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        if let Some(ref p) = expected_path {
            let lower = p.to_lowercase();
            if lower.contains("shadow vpn") && lower.contains("sing-box") && svc_request("GET", "/status", None).is_ok() {
                let _ = svc_request("POST", "/stop", None);
            }
        }
        let target_pid = if pid != 0 {
            pid
        } else if let Some(p) = port {
            find_pid_on_tcp_port(p).unwrap_or(0)
        } else {
            0
        };

        if target_pid != 0 {
            let mut cmd = Command::new("taskkill");
            cmd.args(["/F", "/T", "/PID", &target_pid.to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);
            let killed_ok = cmd.status().map(|s| s.success()).unwrap_or(false);
            std::thread::sleep(Duration::from_millis(350));

            let still_busy = port
                .map(|p| std::net::TcpListener::bind(("127.0.0.1", p)).is_err())
                .unwrap_or(!killed_ok);

            if still_busy {
                let elevated_pid = port.and_then(find_pid_on_tcp_port).unwrap_or(target_pid);
                if elevated_pid != 0 {
                    let _ = run_elevated_taskkill(elevated_pid);
                    std::thread::sleep(Duration::from_millis(450));
                }
            }
        }

        if let Some(p) = port {
            let mut freed = false;
            for _ in 0..5 {
                if std::net::TcpListener::bind(("127.0.0.1", p)).is_ok() {
                    freed = true;
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            if !freed {
                return Err("PORT_STILL_BUSY".to_string());
            }
        }
    }
    Ok(())
}

fn cleanup_sensitive_runtime_files() {
    if let Ok(work_dir) = runtime_dir() {
        let _ = fs::remove_file(work_dir.join("config.json"));
        let _ = fs::remove_file(work_dir.join("probe-config.json"));
        let _ = fs::remove_file(work_dir.join("sing-box.log"));
    }
}

fn stop_core_internal(state: &VpnCoreState) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    let was_svc = state.using_service.lock().map(|g| *g).unwrap_or(false);
    if was_svc || svc_request("GET", "/status", None).is_ok() {
        let _ = svc_request("POST", "/stop", None);
        if let Ok(mut s) = state.using_service.lock() {
            *s = false;
        }
    }
    if let Ok(mut c) = state.connected.lock() {
        *c = false;
    }
    let _ = set_windows_proxy(false, None);
    cleanup_sensitive_runtime_files();
}

/// Start sing-box core (via ShadowVpnSvc if installed, or direct portable child)
#[tauri::command]
fn vpn_start(
    app_handle: tauri::AppHandle,
    config_json: String,
    mode: String,
    proxy_port: Option<u16>,
    state: State<VpnCoreState>,
) -> Result<String, String> {
    stop_core_internal(&state);

    #[cfg(target_os = "windows")]
    check_ports_before_start(&config_json, proxy_port)?;

    let allow_proxy_fallback = mode == "auto" || mode == "mixed";
    let mut effective_mode = vpn_resolve_mode(mode.clone());
    let mut effective_config = if effective_mode == "proxy" {
        strip_tun_inbound_from_config(&config_json)
    } else {
        config_json.clone()
    };

    // In pure TUN mode, explicitly clear Windows system proxy (ProxyEnable = 0 + WM_SETTINGCHANGE / InternetSetOption)
    if effective_mode == "tun" {
        let _ = set_windows_proxy(false, None);
    }

    // 1. Prefer privileged ShadowVpnSvc when installed via setup.exe / .msi (no UAC prompts!)
    if svc_request("GET", "/status", None).is_ok() {
        let payload = serde_json::json!({
            "config_json": effective_config,
            "mode": effective_mode,
        })
        .to_string();

        let resp = svc_request("POST", "/start", Some(&payload))?;
        if !resp.ok {
            return Err(resp.error.unwrap_or_else(|| "ShadowVpnSvc failed to start sing-box".to_string()));
        }

        if effective_mode == "proxy" || effective_mode == "mixed" {
            let port = proxy_port.unwrap_or(10808);
            let addr = format!("127.0.0.1:{port}");
            if let Err(e) = set_windows_proxy(true, Some(&addr)) {
                let _ = svc_request("POST", "/stop", None);
                return Err(e);
            }
        } else if effective_mode == "tun" {
            let _ = set_windows_proxy(false, None);
        }

        if let Ok(mut s) = state.using_service.lock() {
            *s = true;
        }
        if let Ok(mut c) = state.connected.lock() {
            *c = true;
        }
        if let Ok(mut m) = state.mode.lock() {
            *m = effective_mode.clone();
        }
        return Ok(effective_mode);
    }

    // 2. Portable fallback (no service installed)
    let bin_path = find_sing_box_binary()?;
    let work_dir = runtime_dir()?;

    loop {
        if effective_mode == "tun" || effective_mode == "mixed" {
            ensure_wintun_in_dir(&work_dir);
        }
        if effective_mode == "tun" {
            let _ = set_windows_proxy(false, None);
        }

        let config_path = work_dir.join("config.json");
        fs::write(&config_path, effective_config.as_bytes())
            .map_err(|e| format!("Failed to write config.json: {e}"))?;

        let mut cmd = Command::new(&bin_path);
        cmd.arg("run")
            .arg("-c")
            .arg(&config_path)
            .current_dir(&work_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to launch sing-box: {e}"))?;

        let mut tun_perm_fallback = false;

        // Verify sing-box starts cleanly and Clash API (127.0.0.1:9090) becomes ready
        for _ in 0..10 {
            std::thread::sleep(Duration::from_millis(150));
            match child.try_wait() {
                Ok(Some(status)) => {
                    let mut err_text = String::new();
                    if let Some(mut stderr) = child.stderr.take() {
                        let _ = stderr.read_to_string(&mut err_text);
                    }
                    let clean_err = strip_ansi(&err_text);
                    let lower = clean_err.to_lowercase();
                    if (effective_mode == "tun" || effective_mode == "mixed")
                        && (lower.contains("access is denied")
                            || lower.contains("permission")
                            || lower.contains("privilege")
                            || lower.contains("wintun"))
                    {
                        if allow_proxy_fallback {
                            tun_perm_fallback = true;
                            break;
                        }
                        return Err("TUN_ADMIN_REQUIRED".to_string());
                    }
                    let short_err = clean_err.lines().last().unwrap_or("").trim();
                    return Err(if short_err.is_empty() {
                        format!("sing-box exited early ({status})")
                    } else {
                        format!("sing-box error: {short_err}")
                    });
                }
                Ok(None) => {
                    if std::net::TcpStream::connect_timeout(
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
                    return Err(format!("Failed to check sing-box status: {e}"));
                }
            }
        }

        if tun_perm_fallback {
            effective_mode = "proxy".to_string();
            effective_config = strip_tun_inbound_from_config(&config_json);
            continue;
        }

        if effective_mode == "proxy" || effective_mode == "mixed" {
            let port = proxy_port.unwrap_or(10808);
            let addr = format!("127.0.0.1:{port}");
            if let Err(e) = set_windows_proxy(true, Some(&addr)) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e);
            }
        } else if effective_mode == "tun" {
            let _ = set_windows_proxy(false, None);
        }

        if let Ok(mut guard) = state.child.lock() {
            *guard = Some(child);
        }
        if let Ok(mut c) = state.connected.lock() {
            *c = true;
        }
        if let Ok(mut m) = state.mode.lock() {
            *m = effective_mode.clone();
        }
        if let Some(tray_state) = app_handle.try_state::<TrayMenuState>() {
            update_tray_toggle_label(&tray_state, true);
        }

        return Ok(effective_mode);
    }
}

/// Stop sing-box sidecar core and reset Windows proxy
#[tauri::command]
fn vpn_stop(app_handle: tauri::AppHandle, state: State<VpnCoreState>) -> Result<String, String> {
    stop_core_internal(&state);
    if let Some(tray_state) = app_handle.try_state::<TrayMenuState>() {
        update_tray_toggle_label(&tray_state, false);
    }
    Ok("disconnected".into())
}

/// Get real status of sing-box process
#[tauri::command]
fn vpn_status(app_handle: tauri::AppHandle, state: State<VpnCoreState>) -> CoreStatus {
    let mut alive = false;
    let is_svc = state.using_service.lock().map(|g| *g).unwrap_or(false);
    if is_svc {
        if let Ok(resp) = svc_request("GET", "/status", None) {
            alive = resp.connected;
            if !alive {
                let _ = set_windows_proxy(false, None);
                cleanup_sensitive_runtime_files();
            }
        }
    } else if let Ok(mut guard) = state.child.lock() {
        if let Some(child) = guard.as_mut() {
            match child.try_wait() {
                Ok(None) => alive = true,
                _ => {
                    *guard = None;
                    let _ = set_windows_proxy(false, None);
                    cleanup_sensitive_runtime_files();
                }
            }
        }
    }
    if let Ok(mut c) = state.connected.lock() {
        *c = alive;
    }
    if let Some(tray_state) = app_handle.try_state::<TrayMenuState>() {
        update_tray_toggle_label(&tray_state, alive);
    }
    let mode = state
        .mode
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "proxy".to_string());

    CoreStatus {
        connected: alive,
        mode,
        core_engine: "sing-box",
    }
}

/// Real native TCP connect latency measurement (ms)
#[tauri::command]
fn vpn_ping(host: String, port: u16) -> Result<u64, String> {
    use std::net::{TcpStream, ToSocketAddrs};
    use std::time::Instant;

    let addr_str = format!("{host}:{port}");
    let addr = addr_str
        .to_socket_addrs()
        .map_err(|e| e.to_string())?
        .next()
        .ok_or_else(|| "Failed to resolve host".to_string())?;

    let start = Instant::now();
    TcpStream::connect_timeout(&addr, Duration::from_millis(3000)).map_err(|e| e.to_string())?;
    Ok(start.elapsed().as_millis() as u64)
}

/// Start a temporary headless sing-box instance (no TUN, no system proxy) for real URL-test ping when disconnected
#[tauri::command]
fn vpn_ping_probe_start(config_json: String) -> Result<u16, String> {
    let bin_path = find_sing_box_binary()?;
    let work_dir = runtime_dir()?;
    let probe_cfg = work_dir.join("probe-config.json");
    fs::write(&probe_cfg, config_json.as_bytes())
        .map_err(|e| format!("Failed to write probe-config.json: {e}"))?;

    let mut cmd = Command::new(&bin_path);
    cmd.arg("run")
        .arg("-c")
        .arg(&probe_cfg)
        .current_dir(&work_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch sing-box probe: {e}"))?;

    for _ in 0..15 {
        std::thread::sleep(Duration::from_millis(100));
        if let Ok(Some(_)) = child.try_wait() {
            return Err("Probe sing-box exited early".to_string());
        }
        if std::net::TcpStream::connect_timeout(
            &"127.0.0.1:19090".parse().unwrap(),
            Duration::from_millis(80),
        )
        .is_ok()
        {
            return Ok(child.id() as u16);
        }
    }

    let _ = child.kill();
    let _ = child.wait();
    Err("Probe Clash API timeout".to_string())
}

#[tauri::command]
fn vpn_ping_probe_stop(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/PID", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.status();
    }
    if let Ok(work_dir) = runtime_dir() {
        let _ = fs::remove_file(work_dir.join("probe-config.json"));
    }
}

#[tauri::command]
async fn fetch_subscription(url: String) -> Result<serde_json::Value, String> {
    let trimmed = url.trim().to_string();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("Invalid subscription URL".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("Invalid characters in URL".to_string());
    }

    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().iter().any(|u| u.scheme().eq_ignore_ascii_case("https"))
            && !attempt.url().scheme().eq_ignore_ascii_case("https")
        {
            return attempt.error("Blocked insecure redirect from HTTPS to HTTP");
        }
        if attempt.previous().len() >= 10 {
            attempt.stop()
        } else {
            attempt.follow()
        }
    });

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(redirect_policy)
        .user_agent("v2rayNG/1.8.5")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let resp = client
        .get(&trimmed)
        .header(reqwest::header::ACCEPT, "*/*")
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "Timeout (15s)".to_string()
            } else if e.is_connect() {
                format!("Connection/TLS error: {e}")
            } else {
                format!("Request error: {e}")
            }
        })?;

    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }

    let mut headers_map = serde_json::Map::new();
    for key in ["subscription-userinfo", "profile-title", "content-disposition"] {
        if let Some(val) = resp.headers().get(key).and_then(|v| v.to_str().ok()) {
            headers_map.insert(key.to_string(), serde_json::Value::String(val.trim().to_string()));
        }
    }

    let body = resp
        .text()
        .await
        .map_err(|e| format!("Read body error: {e}"))?;

    Ok(serde_json::json!({
        "status": status.as_u16(),
        "headers": headers_map,
        "body": body
    }))
}

struct TrayMenuState {
    header_item: Mutex<Option<MenuItem<tauri::Wry>>>,
    toggle_item: Mutex<Option<MenuItem<tauri::Wry>>>,
    open_item: Mutex<Option<MenuItem<tauri::Wry>>>,
    quit_item: Mutex<Option<MenuItem<tauri::Wry>>>,
    quitting: AtomicBool,
    is_en: AtomicBool,
    last_toggle_at: Mutex<Option<std::time::Instant>>,
}

impl Default for TrayMenuState {
    fn default() -> Self {
        Self {
            header_item: Mutex::new(None),
            toggle_item: Mutex::new(None),
            open_item: Mutex::new(None),
            quit_item: Mutex::new(None),
            quitting: AtomicBool::new(false),
            is_en: AtomicBool::new(false),
            last_toggle_at: Mutex::new(None),
        }
    }
}

fn update_tray_toggle_label(tray_state: &TrayMenuState, connected: bool) {
    let is_en = tray_state.is_en.load(Ordering::SeqCst);
    let toggle_text = if connected {
        if is_en { "Disconnect" } else { "Отключиться" }
    } else if is_en {
        "Connect"
    } else {
        "Подключиться"
    };
    if let Ok(guard) = tray_state.toggle_item.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_text(toggle_text);
        }
    }
}

#[tauri::command]
fn tray_sync(
    tray_state: State<TrayMenuState>,
    server_label: String,
    connected: bool,
    lang: String,
) {
    let is_en = lang.eq_ignore_ascii_case("en");
    tray_state.is_en.store(is_en, Ordering::SeqCst);
    let header_text = if server_label.trim().is_empty() {
        "Shadow VPN".to_string()
    } else {
        server_label.trim().to_string()
    };
    let open_text = if is_en { "Open Shadow VPN" } else { "Перейти в приложение" };
    let quit_text = if is_en { "Exit" } else { "Выйти" };

    if let Ok(guard) = tray_state.header_item.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_text(&header_text);
        }
    }
    update_tray_toggle_label(&tray_state, connected);
    if let Ok(guard) = tray_state.open_item.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_text(open_text);
        }
    }
    if let Ok(guard) = tray_state.quit_item.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_text(quit_text);
        }
    }
}

#[derive(Default)]
struct QrPairState {
    stop_flag: Mutex<Option<Arc<AtomicBool>>>,
}

fn is_valid_lan_v4(v4: std::net::Ipv4Addr) -> bool {
    if v4.is_loopback() || v4.is_link_local() || v4.is_unspecified() {
        return false;
    }
    let oct = v4.octets();
    // Exclude Shadow VPN TUN subnet 172.19.0.0/30
    if oct[0] == 172 && oct[1] == 19 && oct[2] == 0 {
        return false;
    }
    oct[0] == 192 && oct[1] == 168
        || oct[0] == 10
        || (oct[0] == 172 && (16..=31).contains(&oct[1]))
}

fn detect_lan_ipv4() -> Option<String> {
    for probe in ["192.168.1.1:80", "192.168.0.1:80", "10.0.0.1:80", "8.8.8.8:80"] {
        if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(probe).is_ok() {
                if let Ok(addr) = sock.local_addr() {
                    if let std::net::IpAddr::V4(v4) = addr.ip() {
                        if is_valid_lan_v4(v4) {
                            return Some(v4.to_string());
                        }
                    }
                }
            }
        }
    }
    None
}

fn gen_pair_token() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id() as u128;
    format!("{:016x}", (nanos ^ (pid << 32) ^ 0x5A3C9E17u128) & 0xFFFF_FFFF_FFFF_FFFF)
}

#[tauri::command]
fn qr_pair_stop(pair_state: State<'_, QrPairState>) {
    if let Ok(mut guard) = pair_state.stop_flag.lock() {
        if let Some(flag) = guard.take() {
            flag.store(true, Ordering::SeqCst);
        }
    }
}

#[tauri::command]
fn qr_pair_start(app: tauri::AppHandle, pair_state: State<'_, QrPairState>) -> Result<String, String> {
    if let Ok(mut guard) = pair_state.stop_flag.lock() {
        if let Some(old) = guard.take() {
            old.store(true, Ordering::SeqCst);
        }
    }

    let ip = detect_lan_ipv4().ok_or_else(|| "LAN IP not found".to_string())?;
    let listener = std::net::TcpListener::bind("0.0.0.0:0")
        .map_err(|e| format!("Failed to bind pairing socket: {}", e))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to configure pairing socket: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read pairing port: {}", e))?
        .port();

    let token = gen_pair_token();
    let stop = Arc::new(AtomicBool::new(false));
    if let Ok(mut guard) = pair_state.stop_flag.lock() {
        *guard = Some(stop.clone());
    }

    let expected_token = token.clone();
    std::thread::spawn(move || {
        let deadline = std::time::Instant::now() + Duration::from_secs(300);
        while !stop.load(Ordering::SeqCst) && std::time::Instant::now() < deadline {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                    let mut buf = Vec::with_capacity(8192);
                    let mut tmp = [0u8; 4096];
                    let mut header_end = None;
                    let mut content_len: usize = 0;

                    loop {
                        match stream.read(&mut tmp) {
                            Ok(0) => break,
                            Ok(n) => {
                                buf.extend_from_slice(&tmp[..n]);
                                if buf.len() > 600 * 1024 {
                                    break;
                                }
                                if header_end.is_none() {
                                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                                        header_end = Some(pos + 4);
                                        let hdr = String::from_utf8_lossy(&buf[..pos]);
                                        for line in hdr.lines() {
                                            if let Some((k, v)) = line.split_once(':') {
                                                if k.trim().eq_ignore_ascii_case("content-length") {
                                                    content_len = v.trim().parse::<usize>().unwrap_or(0).min(512 * 1024);
                                                }
                                            }
                                        }
                                    }
                                }
                                if let Some(he) = header_end {
                                    if buf.len() >= he + content_len {
                                        break;
                                    }
                                }
                            }
                            Err(_) => break,
                        }
                    }

                    if let Some(he) = header_end {
                        let req_head = String::from_utf8_lossy(&buf[..he]).to_string();
                        let first_line = req_head.lines().next().unwrap_or("");
                        if first_line.starts_with("OPTIONS ") {
                            let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n\r\n";
                            let _ = stream.write_all(resp.as_bytes());
                            continue;
                        }
                        let token_ok = first_line.contains(&format!("t={}", expected_token));
                        if first_line.starts_with("POST ") && token_ok && content_len > 0 && buf.len() >= he + content_len {
                            let body = String::from_utf8_lossy(&buf[he..he + content_len]).to_string();
                            let _ = app.emit("qr-pair-received", body);
                            let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"ok\":true}";
                            let _ = stream.write_all(resp.as_bytes());
                            stop.store(true, Ordering::SeqCst);
                            break;
                        }
                    }
                    let resp = "HTTP/1.1 400 Bad Request\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{\"ok\":false}";
                    let _ = stream.write_all(resp.as_bytes());
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(80));
                }
                Err(_) => break,
            }
        }
    });

    Ok(format!("shadowpair://http://{}:{}/pair?t={}", ip, port, token))
}

fn restore_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit("tray-window-restored", ());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            restore_main_window(app);
            let forwarded_args: Vec<String> = argv
                .into_iter()
                .skip(1)
                .filter(|arg| !arg.trim().is_empty())
                .collect();
            if !forwarded_args.is_empty() {
                let _ = app.emit("single-instance-args", forwarded_args);
            }
        }))
        .manage(VpnCoreState::default())
        .manage(TrayMenuState::default())
        .manage(QrPairState::default())
        .setup(|app| {
            // Clear any stale system proxy or leftover config/log files from an unclean previous exit
            stop_core_internal(&app.state::<VpnCoreState>());

            let header_item = MenuItem::with_id(app, "tray_header", "Shadow VPN", false, None::<&str>)?;
            let toggle_item = MenuItem::with_id(app, "tray_toggle", "Подключиться", true, None::<&str>)?;
            let open_item = MenuItem::with_id(app, "tray_open", "Перейти в приложение", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "tray_quit", "Выйти", true, None::<&str>)?;

            let tray_menu = MenuBuilder::new(app)
                .item(&header_item)
                .separator()
                .item(&toggle_item)
                .item(&open_item)
                .separator()
                .item(&quit_item)
                .build()?;

            {
                let tray_state = app.state::<TrayMenuState>();
                *tray_state.header_item.lock().unwrap() = Some(header_item);
                *tray_state.toggle_item.lock().unwrap() = Some(toggle_item);
                *tray_state.open_item.lock().unwrap() = Some(open_item);
                *tray_state.quit_item.lock().unwrap() = Some(quit_item);
            }

            let tray_icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))
                .or_else(|_| Image::from_bytes(include_bytes!("../icons/icon.png")))?;

            TrayIconBuilder::with_id("shadow-tray")
                .icon(tray_icon)
                .tooltip("Shadow VPN")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "tray_toggle" => {
                        let tray_state = app.state::<TrayMenuState>();
                        let now = std::time::Instant::now();
                        if let Ok(mut guard) = tray_state.last_toggle_at.lock() {
                            if let Some(prev) = *guard {
                                if now.duration_since(prev) < Duration::from_millis(700) {
                                    return;
                                }
                            }
                            *guard = Some(now);
                        }
                        let _ = app.emit("tray-toggle-vpn", ());
                    }
                    "tray_open" => {
                        restore_main_window(app);
                    }
                    "tray_quit" => {
                        let tray_state = app.state::<TrayMenuState>();
                        tray_state.quitting.store(true, Ordering::SeqCst);
                        let vpn_state = app.state::<VpnCoreState>();
                        stop_core_internal(&vpn_state);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } = event {
                        restore_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let tray_state = window.state::<TrayMenuState>();
                if !tray_state.quitting.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.emit("window-hidden-to-tray", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            vpn_start,
            vpn_stop,
            vpn_status,
            vpn_resolve_mode,
            vpn_kill_process,
            vpn_ping,
            vpn_ping_probe_start,
            vpn_ping_probe_stop,
            fetch_subscription,
            tray_sync,
            qr_pair_start,
            qr_pair_stop
        ])
        .build(tauri::generate_context!())
        .expect("error while building Shadow VPN");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<VpnCoreState>();
            stop_core_internal(&state);
        }
    });
}
