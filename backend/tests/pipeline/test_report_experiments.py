"""Synthetic-only checks for the report's experimental protocol."""
import numpy as np
import pytest

from pipeline.report_experiments import choose_k, spatial_split


def test_k_selection_uses_score_then_smaller_k_and_ignores_undefined():
    assert choose_k([{"k": 4, "silhouette": .5}, {"k": 2, "silhouette": .5},
                     {"k": 3, "silhouette": .4}, {"k": 8, "silhouette": None}]) == 2
    with pytest.raises(ValueError, match="No valid"):
        choose_k([{"k": 2, "silhouette": None}])


def test_spatial_partition_preserves_blocks_and_covers_sample():
    x = np.arange(80).reshape(40, 2)
    groups = np.repeat(np.arange(10), 4)
    train, test = spatial_split(x, groups, 42)
    assert not set(groups[train]) & set(groups[test])
    assert sorted(np.r_[train, test]) == list(range(40))
    again = spatial_split(x, groups, 42)
    np.testing.assert_array_equal(train, again[0])
    np.testing.assert_array_equal(test, again[1])
