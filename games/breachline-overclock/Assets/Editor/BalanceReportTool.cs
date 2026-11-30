using System.Diagnostics;
using System.IO;
using Breachline.Balance;
using UnityEditor;
using UnityEngine;

namespace Breachline.Editor
{
    public static class BalanceReportTool
    {
        [MenuItem("Breachline/Run Balance Audit")]
        public static void RunBalanceAudit()
        {
            string report = BalanceSimulator.GenerateMarkdownReport();
            string path = Path.Combine(Directory.GetCurrentDirectory(), "BalanceReport.md");
            File.WriteAllText(path, report);
            UnityEngine.Debug.Log($"[Breachline] Balance report written to: {path}");
        }

        [MenuItem("Breachline/Launch 2-Player Local Test")]
        public static void LaunchTwoPlayerLocalTest()
        {
            string exePath = Path.Combine(Directory.GetCurrentDirectory(), "Builds", "Windows", "Breachline.exe");
            if (!File.Exists(exePath))
            {
                UnityEngine.Debug.LogError($"[Breachline] Build not found at {exePath}. Run Build first.");
                return;
            }

            Process.Start(new ProcessStartInfo(exePath, "--vext-lobby local-test"));
            Process.Start(new ProcessStartInfo(exePath, "--vext-lobby local-test"));
        }
    }
}
