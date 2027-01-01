; 由 build_installer.py 生成，不要手改
[Setup]
AppId={{B4E1F0A2-7C3D-4A6E-9F21-3D5A8C2B7E10}
AppName=xixiの待办
AppVersion=1.9.5
AppVerName=xixiの待办 1.9.5
AppPublisher=xixiの待办
AppPublisherURL=https://github.com/NiUKinGDoM/xixi-todo-desktop
AppSupportURL=https://github.com/NiUKinGDoM/xixi-todo-desktop
DefaultDirName={localappdata}\Programs\XiXiTodo
DefaultGroupName=xixiの待办
DisableProgramGroupPage=yes
DisableDirPage=auto
AllowNoIcons=yes
PrivilegesRequired=lowest
OutputDir=D:\Desktop\buddy\todo-glass\dist
OutputBaseFilename=xixiの待办清单-安装包
SetupIconFile=D:\Desktop\buddy\todo-glass\ui\app.ico
UninstallDisplayIcon={app}\xixi-todo.exe
UninstallDisplayName=xixiの待办
VersionInfoVersion=1.9.5.0
VersionInfoDescription=xixiの待办 安装程序
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
CloseApplicationsFilter=xixi-todo.exe
RestartApplications=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "cn"; MessagesFile: "D:\Desktop\buddy\todo-glass\installer\ChineseSimplified.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式："; Flags: checkedonce
Name: "autostart"; Description: "开机自动启动（打开即是待办小卡片）"; GroupDescription: "启动："; Flags: checkedonce

[Files]
Source: "D:\Desktop\buddy\todo-glass\build\payload\xixi-todo\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\xixiの待办"; Filename: "{app}\xixi-todo.exe"; Comment: "桌面待办小卡片"
Name: "{autodesktop}\xixiの待办"; Filename: "{app}\xixi-todo.exe"; Comment: "桌面待办小卡片"; Tasks: desktopicon

[Registry]
; 和应用内「开机自启动」开关是同一个值，谁都能关掉对方
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "XiXiTodo"; ValueData: """{app}\xixi-todo.exe"""; Flags: uninsdeletevalue; Tasks: autostart

[Code]
// 安装前检查 Edge WebView2 Evergreen Runtime，缺了会弹提示并打开官方下载页
function HasWebView2(): Boolean;
var
  V: string;
begin
  Result := False;
  if RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', V) and (V <> '') then
    Result := True;
  if not Result then
    if RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', V) and (V <> '') then
      Result := True;
  if not Result then
    if RegQueryStringValue(HKCU, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', V) and (V <> '') then
      Result := True;
end;

procedure InitializeWizard();
var
  DummyInt: Integer;
begin
  if not HasWebView2() then
  begin
    MsgBox('未检测到 Microsoft Edge WebView2 运行时，安装后应用可能无法启动。'#13#10'点确定将打开微软官方下载页。', mbInformation, MB_OK);
    ShellExec('open', 'https://edge.microsoft.com/edgewebview2/download', '', '', SW_SHOW, ewNoWait, DummyInt);
  end;
end;

[Run]
Filename: "{app}\xixi-todo.exe"; Description: "打开 xixiの待办"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
