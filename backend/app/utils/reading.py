"""Shared estimate for normalized Markdown on publication and legacy reads."""
import math
import re


def reading_minutes(md_content: str):
    chinese_chars = len(re.findall(r'[\u4e00-\u9fa5]', md_content))
    words = len(re.findall(r'\b\w+\b', md_content))
    total_effective = chinese_chars + words
    minutes = max(1, math.ceil(total_effective / 350))

    return minutes
