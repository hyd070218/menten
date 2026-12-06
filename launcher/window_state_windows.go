package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"unsafe"
)

// The window opens maximized the first time and afterwards where and how big it was when it
// was last closed. The state lives in UserData\window.json next to the program's other data.

var (
	getWindowPlacement = windowAPI.NewProc("GetWindowPlacement")
	setWindowPlacement = windowAPI.NewProc("SetWindowPlacement")
	monitorFromRect    = windowAPI.NewProc("MonitorFromRect")
	windowStateFile    string
)

const (
	swShowNormal       = 1
	swShowMinimized    = 2
	swShowMaximized    = 3
	wpfRestoreToMax    = 0x0002
	monitorDefaultNull = 0
	minRememberedSide  = 320
)

type point struct{ x, y int32 }

// WINDOWPLACEMENT (44 bytes).
type windowPlacement struct {
	length    uint32
	flags     uint32
	showCmd   uint32
	minPos    point
	maxPos    point
	normalPos windowRect
}

type savedWindow struct {
	Maximized bool  `json:"maximized"`
	Left      int32 `json:"left"`
	Top       int32 `json:"top"`
	Right     int32 `json:"right"`
	Bottom    int32 `json:"bottom"`
}

func (s savedWindow) rect() windowRect {
	return windowRect{left: s.Left, top: s.Top, right: s.Right, bottom: s.Bottom}
}

// usable: big enough, and still on a connected monitor (a second screen may be gone).
// Placement rectangles are in workspace coordinates (relative to the primary work area);
// MonitorFromRect takes screen coordinates.
func (s savedWindow) usable(area windowRect) bool {
	if s.Right-s.Left < minRememberedSide || s.Bottom-s.Top < minRememberedSide {
		return false
	}
	rect := windowRect{left: s.Left + area.left, top: s.Top + area.top, right: s.Right + area.left, bottom: s.Bottom + area.top}
	if monitorFromRect.Find() != nil {
		return true
	}
	monitor, _, _ := monitorFromRect.Call(uintptr(unsafe.Pointer(&rect)), monitorDefaultNull)
	return monitor != 0
}

func loadWindowState(dataRoot string) (savedWindow, bool) {
	windowStateFile = filepath.Join(dataRoot, "window.json")
	var state savedWindow
	data, err := os.ReadFile(windowStateFile)
	if err != nil || json.Unmarshal(data, &state) != nil {
		return savedWindow{}, false
	}
	return state, true
}

// creationSize is the size to create the window with, so that the first frame is already
// close to how the window will look once placed.
func creationSize(state savedWindow, found bool, width, height int, area windowRect) (int, int) {
	areaWidth, areaHeight := int(area.right-area.left), int(area.bottom-area.top)
	if areaWidth <= 0 || areaHeight <= 0 {
		return width, height
	}
	if !found || state.Maximized || !state.usable(area) {
		return areaWidth, areaHeight
	}
	return min(int(state.Right-state.Left), areaWidth), min(int(state.Bottom-state.Top), areaHeight)
}

// placeWindow maximizes the window on first run (restoring to the default size, centred), and
// otherwise puts it back where it was. Saved positions on a missing monitor fall back to centred.
func placeWindow(hwnd uintptr, state savedWindow, found bool, width, height int, area windowRect) {
	// Centred in the primary work area, in workspace coordinates.
	centred := windowRect{left: 0, top: 0, right: int32(width), bottom: int32(height)}
	if area.right > area.left && area.bottom > area.top {
		x := max(0, (area.right-area.left-int32(width))/2)
		y := max(0, (area.bottom-area.top-int32(height))/2)
		centred = windowRect{left: x, top: y, right: x + int32(width), bottom: y + int32(height)}
	}
	placement := windowPlacement{showCmd: swShowMaximized, normalPos: centred}
	placement.length = uint32(unsafe.Sizeof(placement))
	if found {
		if state.usable(area) {
			placement.normalPos = state.rect()
		}
		if !state.Maximized {
			placement.showCmd = swShowNormal
		}
	}
	setWindowPlacement.Call(hwnd, uintptr(unsafe.Pointer(&placement)))
}

// saveWindowState records the restored size and position and whether the window was maximized.
// A minimized window is remembered as it will come back.
func saveWindowState(hwnd uintptr) {
	if windowStateFile == "" {
		return
	}
	var placement windowPlacement
	placement.length = uint32(unsafe.Sizeof(placement))
	if ok, _, _ := getWindowPlacement.Call(hwnd, uintptr(unsafe.Pointer(&placement))); ok == 0 {
		return
	}
	rect := placement.normalPos
	state := savedWindow{
		Maximized: placement.showCmd == swShowMaximized || (placement.showCmd == swShowMinimized && placement.flags&wpfRestoreToMax != 0),
		Left:      rect.left, Top: rect.top, Right: rect.right, Bottom: rect.bottom,
	}
	if state.Right-state.Left < minRememberedSide || state.Bottom-state.Top < minRememberedSide {
		return
	}
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return
	}
	temporary := windowStateFile + ".tmp"
	if os.WriteFile(temporary, data, 0o644) != nil {
		return
	}
	if os.Rename(temporary, windowStateFile) != nil {
		_ = os.Remove(temporary)
	}
}
