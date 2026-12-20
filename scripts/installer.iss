[Setup]
AppId=PCVR-StreamChat
AppName=VR Chat Screen
AppVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\PCVR-StreamChat
DefaultGroupName=VR Chat Screen
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=VRChatScreen_Setup_{#AppVersion}
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\VR Chat Screen.exe
Compression=lzma2
SolidCompression=yes
CloseApplications=yes

[Files]
Source: "{#AppDirectory}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\VR Chat Screen"; Filename: "{app}\VR Chat Screen.exe"
Name: "{userdesktop}\VR Chat Screen"; Filename: "{app}\VR Chat Screen.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Run]
Filename: "{app}\VR Chat Screen.exe"; Description: "Launch VR Chat Screen"; Flags: nowait postinstall skipifsilent
