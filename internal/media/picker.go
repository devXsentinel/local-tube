package media

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

var (
	// ErrPickerCancelled is returned when the user closes the native file dialog without selecting.
	ErrPickerCancelled = errors.New("selection cancelled")
	// ErrPickerUnsupported is returned when no native dialog helper is available on the host OS.
	ErrPickerUnsupported = errors.New("native file picker is not supported on this host")
)

// PickFolderNative opens the host operating system's native File Explorer folder picker dialog.
func PickFolderNative(ctx context.Context) (string, error) {
	switch runtime.GOOS {
	case "windows":
		script := `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'CenterScreen'
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'Select Movie Folder (Navigate into folder and click Open)'
$dlg.ValidateNames = $false
$dlg.CheckFileExists = $false
$dlg.CheckPathExists = $true
$dlg.FileName = 'Folder Selection.'
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    $p = $dlg.FileName
    if (-not (Test-Path -LiteralPath $p -PathType Container)) {
        $p = Split-Path -Parent $p
    }
    [Console]::Out.Write($p)
}
`
		return runDialogCommand(ctx, "powershell.exe", "-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", script)

	case "darwin":
		return runDialogCommand(ctx, "osascript", "-e", `POSIX path of (choose folder with prompt "Select Movie Folder")`)

	default:
		if _, err := exec.LookPath("zenity"); err == nil {
			return runDialogCommand(ctx, "zenity", "--file-selection", "--directory", "--title=Select Movie Folder")
		}
		if _, err := exec.LookPath("kdialog"); err == nil {
			return runDialogCommand(ctx, "kdialog", "--getexistingdirectory", ".", "--title", "Select Movie Folder")
		}
		return "", ErrPickerUnsupported
	}
}

// PickVideoFileNative opens the host operating system's native File Explorer dialog to pick a movie file.
func PickVideoFileNative(ctx context.Context) (string, error) {
	switch runtime.GOOS {
	case "windows":
		script := `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'CenterScreen'
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'Select a Movie File'
$dlg.Filter = 'Video Files (*.mp4;*.mkv;*.webm;*.mov;*.m4v)|*.mp4;*.mkv;*.webm;*.mov;*.m4v|All Files (*.*)|*.*'
$dlg.CheckFileExists = $true
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Out.Write($dlg.FileName)
}
`
		return runDialogCommand(ctx, "powershell.exe", "-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", script)

	case "darwin":
		return runDialogCommand(ctx, "osascript", "-e", `POSIX path of (choose file of type {"public.movie"} with prompt "Select a Movie File")`)

	default:
		if _, err := exec.LookPath("zenity"); err == nil {
			return runDialogCommand(ctx, "zenity", "--file-selection", "--title=Select a Movie File", "--file-filter=Video files | *.mp4 *.mkv *.webm *.mov *.m4v")
		}
		if _, err := exec.LookPath("kdialog"); err == nil {
			return runDialogCommand(ctx, "kdialog", "--getopenfilename", ".", "*.mp4 *.mkv *.webm *.mov *.m4v|Video Files")
		}
		return "", ErrPickerUnsupported
	}
}

func runDialogCommand(ctx context.Context, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	out, err := cmd.Output()
	trimmed := strings.TrimSpace(string(out))
	if err != nil {
		// On macOS/Linux, exit code 1 with empty output means the user clicked Cancel.
		if trimmed == "" {
			return "", ErrPickerCancelled
		}
		return "", fmt.Errorf("file dialog failed: %w", err)
	}
	if trimmed == "" {
		return "", ErrPickerCancelled
	}
	return filepath.Clean(trimmed), nil
}
