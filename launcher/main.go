//go:build windows

package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	webview2 "github.com/jchv/go-webview2"
)

const (
	appTitle        = "声序 · 听力与朗读配音工作台"
	startupTimeout  = 25 * time.Second
	createNoWindow  = 0x08000000
	errorIcon       = 0x00000010
	informationIcon = 0x00000040
)

func main() {
	root, err := executableRoot()
	if err != nil {
		showError("无法确定程序目录：" + err.Error())
		return
	}

	paths := struct {
		nodeExe, entry, appRoot, dataRoot, ffmpeg string
	}{
		nodeExe:  filepath.Join(root, "runtime", "node.exe"),
		entry:    filepath.Join(root, "resources", "app", "main.cjs"),
		appRoot:  filepath.Join(root, "resources", "app"),
		dataRoot: filepath.Join(root, "UserData"),
		ffmpeg:   filepath.Join(root, "resources", "bin", "ffmpeg.exe"),
	}
	for label, value := range map[string]string{
		"Node 运行时": paths.nodeExe,
		"程序核心":     paths.entry,
		"FFmpeg":   paths.ffmpeg,
	} {
		if _, statErr := os.Stat(value); statErr != nil {
			showError(fmt.Sprintf("绿色版文件不完整：找不到%s。\n\n请完整解压 ZIP，不要只复制 EXE。\n%s", label, value))
			return
		}
	}
	if err := os.MkdirAll(filepath.Join(paths.dataRoot, "logs"), 0o755); err != nil {
		showError("无法创建 UserData 目录：" + err.Error())
		return
	}

	logPath := filepath.Join(paths.dataRoot, "logs", "backend.log")
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		showError("无法创建后端日志：" + err.Error())
		return
	}
	defer logFile.Close()

	cmd := exec.Command(paths.nodeExe, paths.entry)
	cmd.Dir = paths.appRoot
	cmd.Env = append(os.Environ(),
		"MVS_PORT=0",
		"MVS_APP_ROOT="+paths.appRoot,
		"MVS_DATA_ROOT="+paths.dataRoot,
		"MVS_FFMPEG="+paths.ffmpeg,
		"NODE_ENV=production",
	)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		showError("无法创建后端通信管道：" + err.Error())
		return
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		showError("无法创建错误日志管道：" + err.Error())
		return
	}
	if err := cmd.Start(); err != nil {
		showError("无法启动语音核心：" + err.Error())
		return
	}

	defer func() {
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
		_ = cmd.Wait()
	}()

	ready := make(chan string, 1)
	failures := make(chan error, 2)
	go scanBackend(stdout, logFile, ready, failures)
	go scanBackend(stderr, logFile, ready, failures)

	var url string
	timer := time.NewTimer(startupTimeout)
waitLoop:
	for {
		select {
		case value := <-ready:
			url = strings.TrimSpace(value)
			break waitLoop
		case backendErr := <-failures:
			if backendErr != nil && !errors.Is(backendErr, io.EOF) {
				showError("语音核心启动失败：" + backendErr.Error() + "\n\n日志：" + logPath)
				return
			}
		case <-timer.C:
			showError("语音核心启动超时。\n\n请检查安全软件是否拦截 runtime\\node.exe，或查看日志：\n" + logPath)
			return
		}
	}
	if !timer.Stop() {
		select {
		case <-timer.C:
		default:
		}
	}
	if err := waitHTTP(url+"api/info", 8*time.Second); err != nil {
		showError("本地服务未能正常响应：" + err.Error() + "\n\n日志：" + logPath)
		return
	}

	width, height, area := initialWindowSize()
	saved, found := loadWindowState(paths.dataRoot)
	createWidth, createHeight := creationSize(saved, found, width, height, area)
	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		WindowOptions: webview2.WindowOptions{
			Title:  appTitle,
			Width:  uint(createWidth),
			Height: uint(createHeight),
			IconId: 1,
			Center: true,
		},
	})
	if w == nil {
		showError("无法初始化内嵌界面。\n\nWindows 10/11 通常已自带 WebView2 Runtime；若被精简系统移除，请安装 Microsoft Edge WebView2 Runtime 后重试。")
		return
	}
	defer w.Destroy()
	hwnd := uintptr(w.Window())
	centerWindowInWorkArea(hwnd, createWidth, createHeight, area)
	w.SetSize(min(880, width), min(560, height), webview2.HintMin)
	placeWindow(hwnd, saved, found, width, height, area)
	watchWindowDPI(hwnd)
	w.Navigate(url)
	w.Run()
}

func executableRoot() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	exe, err = filepath.EvalSymlinks(exe)
	if err != nil {
		return "", err
	}
	return filepath.Dir(exe), nil
}

func scanBackend(reader io.Reader, log io.Writer, ready chan<- string, failures chan<- error) {
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 64*1024), 2*1024*1024)
	for scanner.Scan() {
		line := scanner.Text()
		_, _ = fmt.Fprintln(log, line)
		if strings.HasPrefix(line, "MVS_READY ") {
			select {
			case ready <- strings.TrimSpace(strings.TrimPrefix(line, "MVS_READY ")):
			default:
			}
		}
		if strings.HasPrefix(line, "MVS_FATAL ") {
			select {
			case failures <- errors.New(strings.TrimPrefix(line, "MVS_FATAL ")):
			default:
			}
		}
	}
	if err := scanner.Err(); err != nil {
		select {
		case failures <- err:
		default:
		}
	}
}

func waitHTTP(url string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	client := &http.Client{Timeout: 900 * time.Millisecond}
	var last error
	for time.Now().Before(deadline) {
		response, err := client.Get(url)
		if err == nil {
			_ = response.Body.Close()
			if response.StatusCode >= 200 && response.StatusCode < 300 {
				return nil
			}
			last = fmt.Errorf("HTTP %d", response.StatusCode)
		} else {
			last = err
		}
		time.Sleep(120 * time.Millisecond)
	}
	if last == nil {
		last = errors.New("未知错误")
	}
	return last
}

func showError(message string) { messageBox(appTitle, message, errorIcon) }

func messageBox(title, message string, flags uintptr) {
	user32 := syscall.NewLazyDLL("user32.dll")
	proc := user32.NewProc("MessageBoxW")
	titlePtr, _ := syscall.UTF16PtrFromString(title)
	messagePtr, _ := syscall.UTF16PtrFromString(message)
	_, _, _ = proc.Call(0, uintptr(unsafe.Pointer(messagePtr)), uintptr(unsafe.Pointer(titlePtr)), flags)
}
