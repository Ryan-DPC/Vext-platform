using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace Breachline.EditorTools
{
    /// <summary>
    /// Command-line builds, for Windows players and the Linux dedicated server (BuildLinuxServer):
    /// Unity.exe -batchmode -quit -projectPath . -executeMethod Breachline.EditorTools.BreachlineBuild.BuildWindows
    /// </summary>
    public static class BreachlineBuild
    {
        [MenuItem("Breachline/Build Windows")]
        public static void BuildWindows()
        {
            Build("Builds/Windows/Breachline.exe", BuildTarget.StandaloneWindows64, StandaloneBuildSubtarget.Player);
        }

        /// <summary>Needs the "Linux Dedicated Server Build Support" module of this Unity version.</summary>
        [MenuItem("Breachline/Build Linux Dedicated Server")]
        public static void BuildLinuxServer()
        {
            Build("Builds/LinuxServer/Breachline.x86_64", BuildTarget.StandaloneLinux64, StandaloneBuildSubtarget.Server);
        }

        private static void Build(string outputPath, BuildTarget target, StandaloneBuildSubtarget subtarget)
        {
            var scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray();
            if (scenes.Length == 0) scenes = new[] { "Assets/Scenes/Arena.unity" };

            var options = new BuildPlayerOptions
            {
                scenes = scenes,
                locationPathName = outputPath,
                target = target,
                subtarget = (int)subtarget,
                options = BuildOptions.None
            };
            BuildReport report = BuildPipeline.BuildPlayer(options);
            Debug.Log($"[BreachlineBuild] {report.summary.result} ({report.summary.totalSize / (1024 * 1024)} Mo, {report.summary.totalErrors} erreurs)");
            if (Application.isBatchMode)
            {
                EditorApplication.Exit(report.summary.result == BuildResult.Succeeded ? 0 : 1);
            }
        }
    }
}
