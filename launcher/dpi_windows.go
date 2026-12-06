package main

import (
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	windowAPI         = windows.NewLazySystemDLL("user32.dll")
	getSystemDPI      = windowAPI.NewProc("GetDpiForSystem")
	getWorkArea       = windowAPI.NewProc("SystemParametersInfoW")
	setWindowPosition = windowAPI.NewProc("SetWindowPos")
	controls          = windows.NewLazySystemDLL("comctl32.dll")
	setSubclass       = controls.NewProc("SetWindowSubclass")
	forwardSubclass   = controls.NewProc("DefSubclassProc")
	removeSubclass    = controls.NewProc("RemoveWindowSubclass")
)

type windowRect struct {
	left, top, right, bottom int32
}

// The WebView wrapper takes physical pixels. Size the initial window in
// logical pixels and cap it to the primary display's usable area.
func initialWindowSize() (width, height int, area windowRect) {
	dpi := 96
	if getSystemDPI.Find() == nil {
		if value, _, _ := getSystemDPI.Call(); value != 0 {
			dpi = int(value)
		}
	}
	width, height = 1480*dpi/96, 920*dpi/96
	const spiGetWorkArea = 0x0030
	if ok, _, _ := getWorkArea.Call(spiGetWorkArea, 0, uintptr(unsafe.Pointer(&area)), 0); ok != 0 {
		width = min(width, int(area.right-area.left))
		height = min(height, int(area.bottom-area.top))
	}
	return width, height, area
}

func centerWindowInWorkArea(hwnd uintptr, width, height int, area windowRect) {
	if area.right <= area.left || area.bottom <= area.top {
		return
	}
	x := int(area.left) + (int(area.right-area.left)-width)/2
	y := int(area.top) + (int(area.bottom-area.top)-height)/2
	const keepSizeZOrderAndActivation = 0x0001 | 0x0004 | 0x0010
	setWindowPosition.Call(hwnd, 0, uintptr(x), uintptr(y), 0, 0, keepSizeZOrderAndActivation)
}

func watchWindowDPI(hwnd uintptr) {
	callback := syscall.NewCallback(handleWindowDPI)
	setSubclass.Call(hwnd, callback, 1, callback)
}

func handleWindowDPI(hwnd, message, wp, lp, subclassID, refData uintptr) uintptr {
	const (
		wmDPIChanged  = 0x02E0
		wmNCDestroy   = 0x0082
		wmDestroy     = 0x0002
		wmEndSession  = 0x0016
		swpNoZOrder   = 0x0004
		swpNoActivate = 0x0010
	)
	switch message {
	case wmDestroy:
		saveWindowState(hwnd)
	case wmEndSession:
		// Windows is shutting down or signing out: the window may never see WM_DESTROY.
		if wp != 0 {
			saveWindowState(hwnd)
		}
	case wmDPIChanged:
		// Windows supplies a screen-coordinate rectangle for the new scale.
		// Resizing also triggers go-webview2's existing WM_SIZE handler.
		rect := (*windowRect)(unsafe.Pointer(lp))
		setWindowPosition.Call(hwnd, 0, uintptr(rect.left), uintptr(rect.top),
			uintptr(rect.right-rect.left), uintptr(rect.bottom-rect.top), swpNoZOrder|swpNoActivate)
		return 0
	case wmNCDestroy:
		removeSubclass.Call(hwnd, refData, subclassID)
	}
	result, _, _ := forwardSubclass.Call(hwnd, message, wp, lp)
	return result
}
