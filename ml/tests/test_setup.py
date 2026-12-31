"""Lab setup (living-ecosystem-engine task 4.1, Req 8.1): CLI entry point, paths and doctor."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from mlee import cli, doctor
from mlee.paths import ENV_REPO_ROOT, RepoNotFoundError, find_repo_root, repo_paths

ML_DIR = Path(__file__).resolve().parents[1]


def test_repo_root_is_the_game_repository():
    root = find_repo_root()
    assert root == ML_DIR.parent
    assert (root / "package.json").is_file()
    paths = repo_paths()
    assert (paths.schemas / "artifact.v1.json").is_file()
    assert (paths.public_models / "index.json").is_file()
    assert paths.ml == ML_DIR


def test_repo_root_override(monkeypatch, tmp_path):
    monkeypatch.setenv(ENV_REPO_ROOT, str(ML_DIR.parent))
    assert find_repo_root(tmp_path) == ML_DIR.parent
    monkeypatch.setenv(ENV_REPO_ROOT, str(tmp_path))
    with pytest.raises(RepoNotFoundError, match=ENV_REPO_ROOT):
        find_repo_root()


def test_repo_root_not_found(monkeypatch, tmp_path):
    monkeypatch.delenv(ENV_REPO_ROOT, raising=False)
    with pytest.raises(RepoNotFoundError):
        find_repo_root(tmp_path)


def test_help_lists_the_commands(capsys):
    with pytest.raises(SystemExit) as exit_info:
        cli.main(["--help"])
    assert exit_info.value.code == 0
    out = capsys.readouterr().out
    for command in ("doctor", "export", "promote"):
        assert command in out


def test_a_command_is_required(capsys):
    with pytest.raises(SystemExit) as exit_info:
        cli.main([])
    assert exit_info.value.code == 2


@pytest.mark.parametrize("command", ["export", "promote"])
def test_planned_commands_say_when_they_arrive(command, capsys):
    assert cli.main([command]) == 2
    assert "task 4.3" in capsys.readouterr().err


def test_doctor_passes_on_this_setup(capsys):
    assert cli.main(["doctor"]) == 0
    out = capsys.readouterr().out
    assert "[ok  ] python: 3.12" in out
    assert "[ok  ] base packages" in out
    assert "[ok  ] repository" in out
    assert "all required checks passed" in out


def test_doctor_fails_when_a_required_check_fails(monkeypatch, capsys):
    monkeypatch.setattr(doctor, "check_repo", lambda: doctor.Check("repository", False, "not found"))
    assert doctor.run_doctor() == 1
    assert "[FAIL] repository: not found" in capsys.readouterr().out


def test_optional_checks_do_not_fail_the_doctor(monkeypatch, capsys):
    monkeypatch.setattr(doctor, "check_cuda", lambda required: doctor.Check("cuda", False, "no GPU", required=required))
    assert doctor.run_doctor() == 0
    assert "[--  ] cuda: no GPU" in capsys.readouterr().out
    assert doctor.run_doctor(require_cuda=True) == 1


def test_module_entry_point_runs():
    result = subprocess.run([sys.executable, "-m", "mlee", "--version"], capture_output=True, text=True, check=True)
    assert result.stdout.strip().startswith("mlee ")
