; 由 build_installer.py 生成，不要手改
[Setup]
AppId={{B4E1F0A2-7C3D-4A6E-9F21-3D5A8C2B7E10}
AppName=xixiの待办
AppVersion=1.8.11
AppVerName=xixiの待办 1.8.11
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
VersionInfoVersion=1.8.11.0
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

[Run]
Filename: "{app}\xixi-todo.exe"; Description: "打开 xixiの待办"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
