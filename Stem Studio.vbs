Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
appScript = fso.BuildPath(rootDir, "desktop\app.py")

' Prefer local venv pythonw.exe if present, otherwise resolve from PATH
venvPythonw = fso.BuildPath(rootDir, ".venv\Scripts\pythonw.exe")
If fso.FileExists(venvPythonw) Then
    pythonwExe = venvPythonw
Else
    pythonwExe = "pythonw.exe"
End If

shell.CurrentDirectory = rootDir
shell.Run """" & pythonwExe & """ """ & appScript & """", 0, False
