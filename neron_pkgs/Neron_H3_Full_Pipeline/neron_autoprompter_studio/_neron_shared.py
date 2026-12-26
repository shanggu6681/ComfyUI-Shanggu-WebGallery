# -*- coding: utf-8 -*-
"""Небольшие общие помощники для AutoPrompter (без динамических импортов)."""
import os


def _candidate_dirs(folder_name):
    here = os.path.dirname(os.path.abspath(__file__))
    d = here
    for _ in range(5):
        d = os.path.dirname(d)
        yield os.path.join(d, folder_name)
        yield os.path.join(d, "Neron_Studio_H3", folder_name)
    try:
        import folder_paths
        for root in folder_paths.get_folder_paths("custom_nodes"):
            yield os.path.join(root, folder_name)
            try:
                for sub in sorted(os.listdir(root)):
                    yield os.path.join(root, sub, folder_name)
                    yield os.path.join(root, sub, "Neron_Studio_H3", folder_name)
            except Exception:
                pass
    except Exception:
        pass


def shared_prompts_dir():
    """Папка с общими системными промптами Neron (если есть рядом) или None."""
    here = os.path.dirname(os.path.abspath(__file__))
    if os.path.basename(here) == "NeronStudio-AutoPrompter" and os.path.isdir(os.path.join(here, "prompts")):
        return os.path.join(here, "prompts")
    for folder in _candidate_dirs("NeronStudio-AutoPrompter"):
        p = os.path.join(folder, "prompts")
        if os.path.isdir(p):
            return p
    return None


def find_folder(folder_name):
    """Папка соседней ноды Neron или None."""
    here = os.path.dirname(os.path.abspath(__file__))
    if os.path.basename(here) == folder_name:
        return here
    for folder in _candidate_dirs(folder_name):
        if os.path.isdir(folder):
            return folder
    return None
