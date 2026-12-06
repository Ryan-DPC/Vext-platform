---
trigger: glob
globs: games/breachline-overclock/**
---

# Breachline Overclock — Règle AutoTestRunner

À chaque fois qu'une nouvelle fonctionnalité, mécanique, interface UI ou correction de bug est implémentée dans `games/breachline-overclock` :

1. **Ajouter la vérification correspondante** dans `games/breachline-overclock/Assets/Scripts/Testing/AutoTestRunner.cs` (contrôle d'état, assertion/erreur dans le rapport, et/ou capture d'écran événementielle `Capture(...)` si visuel) afin que tout soit vérifiable et visible en arrière-plan.
2. **Ne pas lancer** `games/breachline-overclock/scripts/autotest.ps1` automatiquement sauf si l'utilisateur le demande explicitement.
